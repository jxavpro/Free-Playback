use bytemuck::{Pod, Zeroable};
#[cfg(any(target_os = "windows", target_os = "macos"))]
use cpal::traits::{DeviceTrait, HostTrait};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, PhysicalPosition, PhysicalSize, State, Window, WindowBuilder};

use crate::displays::list_monitors;
use crate::native_decoder::NativeDecoderPool;

#[repr(C)]
#[derive(Copy, Clone, Pod, Zeroable)]
struct Vertex {
    pos: [f32; 2],
    uv: [f32; 2],
}

#[repr(C)]
#[derive(Copy, Clone, Pod, Zeroable)]
struct LayerUniforms {
    h_col0: [f32; 4],
    h_col1: [f32; 4],
    h_col2: [f32; 4],
    transform: [f32; 4],  // scaleX, scaleY, offsetX, offsetY
    grade: [f32; 4],      // brightness, contrast, saturation, rotation_rad
    slice_rect: [f32; 4], // x, y, w, h
    edge_blend: [f32; 4], // left, right, top, bottom
    params0: [f32; 4],    // opacity, edge_gamma, luma_key_threshold, time_sec
    params1: [f32; 4],    // output_mode, generator_type, show_grid, pad
    solid_color: [f32; 4],
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeGpuInfo {
    pub available: bool,
    pub adapter_name: String,
    pub backend: String,
    pub device_type: String,
    pub driver: String,
    pub active_outputs: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeAudioDeviceInfo {
    pub id: String,
    pub name: String,
    pub is_default: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenNativeOutputRequest {
    pub output_id: String,
    pub monitor_index: usize,
    pub fullscreen: bool,
    pub always_on_top: bool,
    pub title: Option<String>,
    pub use_custom_rect: Option<bool>,
    pub custom_x: Option<i32>,
    pub custom_y: Option<i32>,
    pub custom_width: Option<u32>,
    pub custom_height: Option<u32>,
}

struct NativeOutputSurface {
    window: Arc<Window>,
    surface: wgpu::Surface<'static>,
    config: wgpu::SurfaceConfiguration,
}

struct SharedGpuTexture {
    _texture: wgpu::Texture,
    _view: wgpu::TextureView,
    bind_group: wgpu::BindGroup,
    width: u32,
    height: u32,
    last_version: u64,
}

struct GpuCore {
    instance: wgpu::Instance,
    device: wgpu::Device,
    queue: wgpu::Queue,
    pipeline_normal: wgpu::RenderPipeline,
    pipeline_add: wgpu::RenderPipeline,
    bind_group_layout: wgpu::BindGroupLayout,
    uniform_buffer: wgpu::Buffer,
    vertex_buffer: wgpu::Buffer,
    vertex_count: u32,
    sampler: wgpu::Sampler,
    fallback_bind_group: wgpu::BindGroup,
    surface_format: wgpu::TextureFormat,
    info: NativeGpuInfo,
    outputs: HashMap<String, NativeOutputSurface>,
    media_textures: HashMap<String, SharedGpuTexture>,
    decoder_pool: NativeDecoderPool,
    last_seek_seq: u64,
}

pub struct NativeGpuState {
    core: Arc<Mutex<Option<GpuCore>>>,
    latest_show_state: Arc<Mutex<Option<serde_json::Value>>>,
    render_started: Mutex<bool>,
}

impl Default for NativeGpuState {
    fn default() -> Self {
        Self {
            core: Arc::new(Mutex::new(None)),
            latest_show_state: Arc::new(Mutex::new(None)),
            render_started: Mutex::new(false),
        }
    }
}

fn compute_homography_cols(pin: &serde_json::Value) -> ([f32; 4], [f32; 4], [f32; 4]) {
    let pt = |key: &str, dx: f32, dy: f32| -> (f32, f32) {
        let arr = pin.get(key).and_then(|v| v.as_array());
        if let Some(a) = arr {
            if a.len() == 2 {
                return (
                    a[0].as_f64().unwrap_or(dx as f64) as f32,
                    a[1].as_f64().unwrap_or(dy as f64) as f32,
                );
            }
        }
        (dx, dy)
    };
    let (x0, y0) = pt("tl", 0.0, 0.0);
    let (x1, y1) = pt("tr", 1.0, 0.0);
    let (x2, y2) = pt("br", 1.0, 1.0);
    let (x3, y3) = pt("bl", 0.0, 1.0);

    let dx1 = x1 - x2;
    let dy1 = y1 - y2;
    let dx2 = x3 - x2;
    let dy2 = y3 - y2;
    let sx = x0 - x1 + x2 - x3;
    let sy = y0 - y1 + y2 - y3;

    let det = dx1 * dy2 - dx2 * dy1;
    if det.abs() < 1e-6 {
        return ([1.0, 0.0, 0.0, 0.0], [0.0, 1.0, 0.0, 0.0], [0.0, 0.0, 1.0, 0.0]);
    }

    let g = (sx * dy2 - dx2 * sy) / det;
    let h = (dx1 * sy - sx * dy1) / det;
    let a = x1 - x0 + g * x1;
    let b = x3 - x0 + h * x3;
    let c = x0;
    let d = y1 - y0 + g * y1;
    let e = y3 - y0 + h * y3;
    let f = y0;

    ([a, d, g, 0.0], [b, e, h, 0.0], [c, f, 1.0, 0.0])
}

fn hex_to_rgb(hex: &str) -> [f32; 4] {
    let clean = hex.trim_start_matches('#');
    if clean.len() == 6 {
        let r = u8::from_str_radix(&clean[0..2], 16).unwrap_or(0) as f32 / 255.0;
        let g = u8::from_str_radix(&clean[2..4], 16).unwrap_or(0) as f32 / 255.0;
        let b = u8::from_str_radix(&clean[4..6], 16).unwrap_or(0) as f32 / 255.0;
        return [r, g, b, 1.0];
    }
    [0.0, 0.0, 0.0, 1.0]
}

fn build_subdivided_quad() -> Vec<Vertex> {
    let grid = 8;
    let mut verts = Vec::with_capacity(grid * grid * 6);
    for gy in 0..grid {
        for gx in 0..grid {
            let u0 = gx as f32 / grid as f32;
            let v0 = gy as f32 / grid as f32;
            let u1 = (gx + 1) as f32 / grid as f32;
            let v1 = (gy + 1) as f32 / grid as f32;
            let v = |u, w| Vertex { pos: [u, w], uv: [u, w] };
            verts.push(v(u0, v0));
            verts.push(v(u1, v0));
            verts.push(v(u0, v1));
            verts.push(v(u1, v0));
            verts.push(v(u1, v1));
            verts.push(v(u0, v1));
        }
    }
    verts
}

fn create_pipeline(
    device: &wgpu::Device,
    layout: &wgpu::PipelineLayout,
    shader: &wgpu::ShaderModule,
    format: wgpu::TextureFormat,
    blend: wgpu::BlendState,
) -> wgpu::RenderPipeline {
    device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
        label: Some("free-playback-compositor-pipeline"),
        layout: Some(layout),
        vertex: wgpu::VertexState {
            module: shader,
            entry_point: Some("vs_main"),
            buffers: &[wgpu::VertexBufferLayout {
                array_stride: std::mem::size_of::<Vertex>() as wgpu::BufferAddress,
                step_mode: wgpu::VertexStepMode::Vertex,
                attributes: &[
                    wgpu::VertexAttribute {
                        offset: 0,
                        shader_location: 0,
                        format: wgpu::VertexFormat::Float32x2,
                    },
                    wgpu::VertexAttribute {
                        offset: 8,
                        shader_location: 1,
                        format: wgpu::VertexFormat::Float32x2,
                    },
                ],
            }],
            compilation_options: Default::default(),
        },
        fragment: Some(wgpu::FragmentState {
            module: shader,
            entry_point: Some("fs_main"),
            targets: &[Some(wgpu::ColorTargetState {
                format,
                blend: Some(blend),
                write_mask: wgpu::ColorWrites::ALL,
            })],
            compilation_options: Default::default(),
        }),
        primitive: wgpu::PrimitiveState {
            topology: wgpu::PrimitiveTopology::TriangleList,
            ..Default::default()
        },
        depth_stencil: None,
        multisample: wgpu::MultisampleState::default(),
        multiview: None,
        cache: None,
    })
}

fn init_gpu_core() -> Result<GpuCore, String> {
    let instance = wgpu::Instance::new(wgpu::InstanceDescriptor {
        backends: wgpu::Backends::PRIMARY,
        ..Default::default()
    });

    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        compatible_surface: None,
        force_fallback_adapter: false,
    }))
    .ok_or_else(|| "No compatible hardware GPU adapter found for wgpu".to_string())?;

    let adapter_info = adapter.get_info();
    let (device, queue) = pollster::block_on(adapter.request_device(
        &wgpu::DeviceDescriptor {
            label: Some("free-playback-gpu-device"),
            required_features: wgpu::Features::empty(),
            required_limits: wgpu::Limits::default(),
            memory_hints: wgpu::MemoryHints::Performance,
        },
        None,
    ))
    .map_err(|e| format!("Failed to create wgpu device: {e}"))?;

    let surface_format = wgpu::TextureFormat::Bgra8Unorm;
    let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: Some("compositor.wgsl"),
        source: wgpu::ShaderSource::Wgsl(include_str!("compositor.wgsl").into()),
    });

    let bind_group_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
        label: Some("compositor-bgl"),
        entries: &[
            wgpu::BindGroupLayoutEntry {
                binding: 0,
                visibility: wgpu::ShaderStages::VERTEX_FRAGMENT,
                ty: wgpu::BindingType::Buffer {
                    ty: wgpu::BufferBindingType::Uniform,
                    has_dynamic_offset: false,
                    min_binding_size: None,
                },
                count: None,
            },
            wgpu::BindGroupLayoutEntry {
                binding: 1,
                visibility: wgpu::ShaderStages::FRAGMENT,
                ty: wgpu::BindingType::Texture {
                    sample_type: wgpu::TextureSampleType::Float { filterable: true },
                    view_dimension: wgpu::TextureViewDimension::D2,
                    multisampled: false,
                },
                count: None,
            },
            wgpu::BindGroupLayoutEntry {
                binding: 2,
                visibility: wgpu::ShaderStages::FRAGMENT,
                ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                count: None,
            },
        ],
    });

    let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
        label: Some("compositor-pipeline-layout"),
        bind_group_layouts: &[&bind_group_layout],
        push_constant_ranges: &[],
    });

    let pipeline_normal = create_pipeline(
        &device,
        &pipeline_layout,
        &shader,
        surface_format,
        wgpu::BlendState::ALPHA_BLENDING,
    );

    let pipeline_add = create_pipeline(
        &device,
        &pipeline_layout,
        &shader,
        surface_format,
        wgpu::BlendState {
            color: wgpu::BlendComponent {
                src_factor: wgpu::BlendFactor::SrcAlpha,
                dst_factor: wgpu::BlendFactor::One,
                operation: wgpu::BlendOperation::Add,
            },
            alpha: wgpu::BlendComponent::OVER,
        },
    );

    let verts = build_subdivided_quad();
    let vertex_count = verts.len() as u32;
    let vertex_buffer = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("quad-vb"),
        size: (verts.len() * std::mem::size_of::<Vertex>()) as u64,
        usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    });
    queue.write_buffer(&vertex_buffer, 0, bytemuck::cast_slice(&verts));

    let uniform_buffer = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("layer-ub"),
        size: std::mem::size_of::<LayerUniforms>() as u64,
        usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    });

    let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
        label: Some("linear-sampler"),
        mag_filter: wgpu::FilterMode::Linear,
        min_filter: wgpu::FilterMode::Linear,
        address_mode_u: wgpu::AddressMode::ClampToEdge,
        address_mode_v: wgpu::AddressMode::ClampToEdge,
        ..Default::default()
    });

    // 1x1 black fallback texture so pure GLSL shader generators always have a valid binding
    let fallback_tex = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("fallback-1x1"),
        size: wgpu::Extent3d {
            width: 1,
            height: 1,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: wgpu::TextureFormat::Rgba8Unorm,
        usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
        view_formats: &[],
    });
    queue.write_texture(
        wgpu::ImageCopyTexture {
            texture: &fallback_tex,
            mip_level: 0,
            origin: wgpu::Origin3d::ZERO,
            aspect: wgpu::TextureAspect::All,
        },
        &[0u8, 0, 0, 255],
        wgpu::ImageDataLayout {
            offset: 0,
            bytes_per_row: Some(4),
            rows_per_image: Some(1),
        },
        wgpu::Extent3d {
            width: 1,
            height: 1,
            depth_or_array_layers: 1,
        },
    );
    let fallback_view = fallback_tex.create_view(&Default::default());
    let fallback_bind_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: Some("fallback-bg"),
        layout: &bind_group_layout,
        entries: &[
            wgpu::BindGroupEntry {
                binding: 0,
                resource: uniform_buffer.as_entire_binding(),
            },
            wgpu::BindGroupEntry {
                binding: 1,
                resource: wgpu::BindingResource::TextureView(&fallback_view),
            },
            wgpu::BindGroupEntry {
                binding: 2,
                resource: wgpu::BindingResource::Sampler(&sampler),
            },
        ],
    });

    let info = NativeGpuInfo {
        available: true,
        adapter_name: adapter_info.name,
        backend: format!("{:?}", adapter_info.backend),
        device_type: format!("{:?}", adapter_info.device_type),
        driver: adapter_info.driver,
        active_outputs: 0,
    };

    Ok(GpuCore {
        instance,
        device,
        queue,
        pipeline_normal,
        pipeline_add,
        bind_group_layout,
        uniform_buffer,
        vertex_buffer,
        vertex_count,
        sampler,
        fallback_bind_group,
        surface_format,
        info,
        outputs: HashMap::new(),
        media_textures: HashMap::new(),
        decoder_pool: NativeDecoderPool::default(),
        last_seek_seq: 0,
    })
}

fn ensure_gpu_initialized(state: &NativeGpuState) -> Result<(), String> {
    let mut guard = state.core.lock().map_err(|_| "GPU lock poisoned".to_string())?;
    if guard.is_none() {
        *guard = Some(init_gpu_core()?);
    }
    drop(guard);

    // Start background 60Hz native GPU render loop once
    let mut started = state
        .render_started
        .lock()
        .map_err(|_| "Render flag lock poisoned".to_string())?;
    if !*started {
        *started = true;
        let core_arc = Arc::clone(&state.core);
        let show_arc = Arc::clone(&state.latest_show_state);
        thread::spawn(move || {
            let boot = Instant::now();
            loop {
                let frame_start = Instant::now();
                let show_opt = show_arc.lock().ok().and_then(|g| g.clone());
                if let Ok(mut core_guard) = core_arc.lock() {
                    if let Some(core) = core_guard.as_mut() {
                        if !core.outputs.is_empty() {
                            if let Some(ref show) = show_opt {
                                let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                                    render_all_native_outputs(core, show, boot.elapsed().as_secs_f32());
                                }));
                            }
                        }
                    }
                }
                let elapsed = frame_start.elapsed();
                if elapsed < Duration::from_millis(16) {
                    thread::sleep(Duration::from_millis(16) - elapsed);
                }
            }
        });
    }
    Ok(())
}

fn upload_or_update_texture(
    core: &mut GpuCore,
    key: &str,
    width: u32,
    height: u32,
    rgba: &[u8],
    version: u64,
) {
    let needs_recreate = match core.media_textures.get(key) {
        Some(existing) => existing.width != width || existing.height != height,
        None => true,
    };

    if needs_recreate {
        let tex = core.device.create_texture(&wgpu::TextureDescriptor {
            label: Some("media-tex"),
            size: wgpu::Extent3d {
                width,
                height,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::Rgba8Unorm,
            usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
            view_formats: &[],
        });
        let view = tex.create_view(&Default::default());
        let bind_group = core.device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("media-bg"),
            layout: &core.bind_group_layout,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: core.uniform_buffer.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::TextureView(&view),
                },
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: wgpu::BindingResource::Sampler(&core.sampler),
                },
            ],
        });
        core.media_textures.insert(
            key.to_string(),
            SharedGpuTexture {
                _texture: tex,
                _view: view,
                bind_group,
                width,
                height,
                last_version: 0,
            },
        );
    }

    if let Some(entry) = core.media_textures.get_mut(key) {
        if entry.last_version != version {
            core.queue.write_texture(
                wgpu::ImageCopyTexture {
                    texture: &entry._texture,
                    mip_level: 0,
                    origin: wgpu::Origin3d::ZERO,
                    aspect: wgpu::TextureAspect::All,
                },
                rgba,
                wgpu::ImageDataLayout {
                    offset: 0,
                    bytes_per_row: Some(width * 4),
                    rows_per_image: Some(height),
                },
                wgpu::Extent3d {
                    width,
                    height,
                    depth_or_array_layers: 1,
                },
            );
            entry.last_version = version;
        }
    }
}

fn render_all_native_outputs(core: &mut GpuCore, show: &serde_json::Value, time_sec: f32) {
    let freeze = show["freeze"].as_bool().unwrap_or(false);
    if freeze {
        return;
    }
    let blackout = show["blackout"].as_bool().unwrap_or(false);
    let is_playing = show["isPlaying"].as_bool().unwrap_or(true);
    let master_opacity = show["masterOpacity"].as_f64().unwrap_or(1.0) as f32;
    let active_col_id = show["activeColumnId"].as_str().unwrap_or("");
    let layers = match show["layers"].as_array() {
        Some(l) => l,
        None => return,
    };
    let columns = match show["columns"].as_array() {
        Some(c) => c,
        None => return,
    };
    let active_col = columns
        .iter()
        .find(|c| c["id"].as_str() == Some(active_col_id));

    // Handle seek requests from timeline scrub bar
    if let Some(seek_obj) = show.get("seekRequest").and_then(|v| v.as_object()) {
        let seq = seek_obj.get("seq").and_then(|v| v.as_u64()).unwrap_or(0);
        if seq != 0 && seq != core.last_seek_seq {
            core.last_seek_seq = seq;
            let seek_sec = seek_obj.get("timeSec").and_then(|v| v.as_f64()).unwrap_or(0.0);
            if let Some(col) = active_col {
                if let Some(clips) = col["clips"].as_object() {
                    for clip in clips.values() {
                        if clip["kind"].as_str() == Some("video") {
                            if let Some(fp) = clip["filePath"].as_str() {
                                core.decoder_pool.seek_video(fp, seek_sec);
                                if let Some(tex) = core.media_textures.get_mut(fp) {
                                    tex.last_version = 0;
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    // Collect active media paths & decode ONCE into shared GPU textures (only clone when version changes)
    let mut active_video_paths = Vec::new();
    let _ = is_playing;
    if let Some(col) = active_col {
        if let Some(clips) = col["clips"].as_object() {
            for clip in clips.values() {
                let kind = clip["kind"].as_str().unwrap_or("");
                if let Some(fp) = clip["filePath"].as_str() {
                    if kind == "video" {
                        active_video_paths.push(fp.to_string());
                        let last_ver = core
                            .media_textures
                            .get(fp)
                            .map(|t| t.last_version)
                            .unwrap_or(0);
                        if let Some(frame) =
                            core.decoder_pool.get_video_frame_if_newer(fp, last_ver)
                        {
                            upload_or_update_texture(
                                core,
                                fp,
                                frame.width,
                                frame.height,
                                &frame.rgba,
                                frame.version,
                            );
                        }
                    } else if kind == "image" {
                        if let Some(frame) = core.decoder_pool.get_image(fp) {
                            upload_or_update_texture(
                                core,
                                fp,
                                frame.width,
                                frame.height,
                                &frame.rgba,
                                frame.version,
                            );
                        }
                    }
                }
            }
        }
    }
    core.decoder_pool.prune_unused_videos(&active_video_paths);

    let has_solo = layers.iter().any(|l| l["solo"].as_bool().unwrap_or(false));
    let outputs_cfg = show["outputs"].as_array();

    let output_ids: Vec<String> = core.outputs.keys().cloned().collect();
    for out_id in output_ids {
        let out_cfg = outputs_cfg.and_then(|arr| {
            arr.iter()
                .find(|o| o["id"].as_str() == Some(out_id.as_str()))
        });

        let out_brightness = out_cfg
            .and_then(|o| o["brightness"].as_f64())
            .unwrap_or(1.0) as f32;
        let show_grid = out_cfg
            .and_then(|o| o["showTestGrid"].as_bool())
            .unwrap_or(false);
        let luma_thresh = out_cfg
            .and_then(|o| o["lumaKeyThreshold"].as_f64())
            .unwrap_or(0.0) as f32;
        let out_mode_str = out_cfg
            .and_then(|o| o["outputMode"].as_str())
            .unwrap_or("standard");
        let out_mode_f = match out_mode_str {
            "fill" => 1.0,
            "key" => 2.0,
            "keyInverted" => 3.0,
            _ => 0.0,
        };

        let slice_x = out_cfg.and_then(|o| o["slice"]["x"].as_f64()).unwrap_or(0.0) as f32;
        let slice_y = out_cfg.and_then(|o| o["slice"]["y"].as_f64()).unwrap_or(0.0) as f32;
        let slice_w = out_cfg.and_then(|o| o["slice"]["w"].as_f64()).unwrap_or(1.0) as f32;
        let slice_h = out_cfg.and_then(|o| o["slice"]["h"].as_f64()).unwrap_or(1.0) as f32;

        let edge_l = out_cfg.and_then(|o| o["edgeBlend"]["left"].as_f64()).unwrap_or(0.0) as f32;
        let edge_r = out_cfg.and_then(|o| o["edgeBlend"]["right"].as_f64()).unwrap_or(0.0) as f32;
        let edge_t = out_cfg.and_then(|o| o["edgeBlend"]["top"].as_f64()).unwrap_or(0.0) as f32;
        let edge_b = out_cfg.and_then(|o| o["edgeBlend"]["bottom"].as_f64()).unwrap_or(0.0) as f32;
        let edge_gamma = out_cfg.and_then(|o| o["edgeBlend"]["gamma"].as_f64()).unwrap_or(2.2) as f32;

        let surface_frame = {
            let out_surf = match core.outputs.get_mut(&out_id) {
                Some(s) => s,
                None => continue,
            };
            // Keep swapchain matched to physical window size
            if let Ok(sz) = out_surf.window.inner_size() {
                if sz.width > 0
                    && sz.height > 0
                    && (sz.width != out_surf.config.width || sz.height != out_surf.config.height)
                {
                    out_surf.config.width = sz.width;
                    out_surf.config.height = sz.height;
                    out_surf.surface.configure(&core.device, &out_surf.config);
                }
            }
            match out_surf.surface.get_current_texture() {
                Ok(f) => f,
                Err(wgpu::SurfaceError::Lost | wgpu::SurfaceError::Outdated) => {
                    // Auto-recover swapchain after monitor hot-plug / DPI change / alt-tab
                    out_surf.surface.configure(&core.device, &out_surf.config);
                    continue;
                }
                Err(_) => continue,
            }
        };

        let view = surface_frame
            .texture
            .create_view(&wgpu::TextureViewDescriptor::default());
        let mut encoder = core
            .device
            .create_command_encoder(&wgpu::CommandEncoderDescriptor {
                label: Some("native-output-encoder"),
            });

        // Clear to black first
        {
            let _clear_pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("clear-pass"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: &view,
                    resolve_target: None,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Clear(wgpu::Color::BLACK),
                        store: wgpu::StoreOp::Store,
                    },
                })],
                depth_stencil_attachment: None,
                timestamp_writes: None,
                occlusion_query_set: None,
            });
        }

        let eff_master = if blackout {
            0.0
        } else {
            (master_opacity * out_brightness).clamp(0.0, 1.0)
        };

        if eff_master > 0.001 {
            if let Some(col) = active_col {
                for layer in layers {
                    if layer["muted"].as_bool().unwrap_or(false) {
                        continue;
                    }
                    if has_solo && !layer["solo"].as_bool().unwrap_or(false) {
                        continue;
                    }
                    let lid = layer["id"].as_str().unwrap_or("");
                    let clip = match col["clips"].get(lid) {
                        Some(c) if c.is_object() => c,
                        _ => continue,
                    };
                    let kind = clip["kind"].as_str().unwrap_or("empty");
                    if kind == "empty" {
                        continue;
                    }

                    let gen_type: f32 = match kind {
                        "solid" => 1.0,
                        "pattern" => match clip["pattern"].as_str().unwrap_or("") {
                            "gradient" => 2.0,
                            "pulse" => 3.0,
                            "smpte" => 4.0,
                            "grid" | "alignment" => 5.0,
                            _ => 2.0,
                        },
                        _ => 0.0,
                    };

                    let tex_key = clip["filePath"].as_str().unwrap_or("");
                    if gen_type == 0.0 && !core.media_textures.contains_key(tex_key) {
                        continue;
                    }

                    let pin_val = out_cfg
                        .map(|o| &o["cornerPin"])
                        .unwrap_or(&layer["cornerPin"]);
                    let (h0, h1, h2) = compute_homography_cols(pin_val);
                    let layer_op = layer["opacity"].as_f64().unwrap_or(1.0) as f32;
                    let blend_mode = layer["blendMode"].as_str().unwrap_or("normal");

                    let uniforms = LayerUniforms {
                        h_col0: h0,
                        h_col1: h1,
                        h_col2: h2,
                        transform: [
                            clip["scaleX"].as_f64().unwrap_or(1.0) as f32,
                            clip["scaleY"].as_f64().unwrap_or(1.0) as f32,
                            clip["offsetX"].as_f64().unwrap_or(0.0) as f32,
                            clip["offsetY"].as_f64().unwrap_or(0.0) as f32,
                        ],
                        grade: [
                            clip["colorGrade"]["brightness"].as_f64().unwrap_or(0.0) as f32,
                            clip["colorGrade"]["contrast"].as_f64().unwrap_or(1.0) as f32,
                            clip["colorGrade"]["saturation"].as_f64().unwrap_or(1.0) as f32,
                            (clip["rotation"].as_f64().unwrap_or(0.0) as f32).to_radians(),
                        ],
                        slice_rect: [slice_x, slice_y, slice_w, slice_h],
                        edge_blend: [edge_l, edge_r, edge_t, edge_b],
                        params0: [layer_op * eff_master, edge_gamma, luma_thresh, time_sec],
                        params1: [
                            out_mode_f,
                            gen_type,
                            if show_grid { 1.0 } else { 0.0 },
                            0.0,
                        ],
                        solid_color: hex_to_rgb(clip["solidColor"].as_str().unwrap_or("#000000")),
                    };

                    core.queue
                        .write_buffer(&core.uniform_buffer, 0, bytemuck::bytes_of(&uniforms));

                    let bg = if gen_type == 0.0 {
                        &core.media_textures[tex_key].bind_group
                    } else {
                        &core.fallback_bind_group
                    };
                    let pipeline = if blend_mode == "add" || blend_mode == "screen" {
                        &core.pipeline_add
                    } else {
                        &core.pipeline_normal
                    };

                    let mut rpass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                        label: Some("layer-pass"),
                        color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                            view: &view,
                            resolve_target: None,
                            ops: wgpu::Operations {
                                load: wgpu::LoadOp::Load,
                                store: wgpu::StoreOp::Store,
                            },
                        })],
                        depth_stencil_attachment: None,
                        timestamp_writes: None,
                        occlusion_query_set: None,
                    });
                    rpass.set_pipeline(pipeline);
                    rpass.set_bind_group(0, bg, &[]);
                    rpass.set_vertex_buffer(0, core.vertex_buffer.slice(..));
                    rpass.draw(0..core.vertex_count, 0..1);
                }
            }
        }

        core.queue.submit(std::iter::once(encoder.finish()));
        surface_frame.present();
    }
}

/// Query native Rust wgpu hardware GPU adapter info (DirectX 12 / Metal / Vulkan).
#[tauri::command]
pub fn get_native_gpu_info(state: State<'_, NativeGpuState>) -> NativeGpuInfo {
    if ensure_gpu_initialized(&state).is_ok() {
        if let Ok(guard) = state.core.lock() {
            if let Some(core) = guard.as_ref() {
                let mut info = core.info.clone();
                info.active_outputs = core.outputs.len();
                return info;
            }
        }
    }
    NativeGpuInfo {
        available: false,
        adapter_name: "Software / No Hardware Adapter".to_string(),
        backend: "None".to_string(),
        device_type: "Cpu".to_string(),
        driver: "".to_string(),
        active_outputs: 0,
    }
}

/// Enumerate real OS audio output interfaces natively via cpal (Windows WASAPI / macOS CoreAudio).
#[tauri::command]
pub fn list_native_audio_devices() -> Vec<NativeAudioDeviceInfo> {
    #[cfg(any(target_os = "windows", target_os = "macos"))]
    {
        let host = cpal::default_host();
        let default_name = host
            .default_output_device()
            .and_then(|d| d.name().ok())
            .unwrap_or_default();

        let mut out = Vec::new();
        if let Ok(devices) = host.output_devices() {
            for (idx, dev) in devices.enumerate() {
                if let Ok(name) = dev.name() {
                    let is_default = !default_name.is_empty() && name == default_name;
                    out.push(NativeAudioDeviceInfo {
                        id: format!("cpal-{idx}"),
                        name,
                        is_default,
                    });
                }
            }
        }
        return out;
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        vec![NativeAudioDeviceInfo {
            id: "default".to_string(),
            name: "System Default Audio Output".to_string(),
            is_default: true,
        }]
    }
}

/// Update the shared show state consumed by the 60fps native Rust wgpu render thread.
#[tauri::command]
pub fn update_native_gpu_state(state: State<'_, NativeGpuState>, payload: serde_json::Value) {
    if let Ok(mut guard) = state.latest_show_state.lock() {
        *guard = Some(payload);
    }
}

/// Open a pure native OS fullscreen window (ZERO WebView2!) rendered directly by Rust wgpu (DX12 / Metal / Vulkan).
#[tauri::command]
pub async fn open_native_output(
    app: AppHandle,
    state: State<'_, NativeGpuState>,
    req: OpenNativeOutputRequest,
) -> Result<String, String> {
    ensure_gpu_initialized(&state)?;

    let label = format!("native-out-{}", req.output_id);
    let monitors = list_monitors(app.clone())?;
    let target = monitors
        .get(req.monitor_index)
        .or_else(|| monitors.first())
        .ok_or_else(|| "No monitors detected".to_string())?;

    // Remove any existing surface for this output_id cleanly first
    if let Ok(mut guard) = state.core.lock() {
        if let Some(core) = guard.as_mut() {
            if let Some(old) = core.outputs.remove(&req.output_id) {
                let _ = old.window.close();
            }
        }
    }

    let use_custom = req.use_custom_rect.unwrap_or(false);
    let phys_x = if use_custom {
        target.x + req.custom_x.unwrap_or(0)
    } else {
        target.x
    };
    let phys_y = if use_custom {
        target.y + req.custom_y.unwrap_or(0)
    } else {
        target.y
    };
    let phys_w = if use_custom {
        req.custom_width.unwrap_or(target.width).clamp(128, 8192)
    } else {
        target.width
    };
    let phys_h = if use_custom {
        req.custom_height.unwrap_or(target.height).clamp(128, 8192)
    } else {
        target.height
    };
    let borderless = req.fullscreen || use_custom;

    let scale = target.scale_factor.max(1.0);
    let title = req
        .title
        .unwrap_or_else(|| format!("Free-Playback Native GPU Output — {}", target.name));

    // Create pure native OS window (no WebView2!) via tauri::WindowBuilder
    let window = WindowBuilder::new(&app, &label)
        .title(title)
        .position((phys_x as f64) / scale, (phys_y as f64) / scale)
        .inner_size((phys_w as f64) / scale, (phys_h as f64) / scale)
        .decorations(!borderless)
        .always_on_top(req.always_on_top || use_custom)
        .resizable(!borderless)
        .skip_taskbar(borderless)
        .build()
        .map_err(|e| format!("Failed to create native OS output window '{label}': {e}"))?;

    let _ = window.set_position(PhysicalPosition::new(phys_x, phys_y));
    let _ = window.set_size(PhysicalSize::new(phys_w, phys_h));
    if req.fullscreen && !use_custom {
        let _ = window.set_fullscreen(true);
    }

    let win_arc = Arc::new(window);
    let phys_size = win_arc
        .inner_size()
        .unwrap_or(PhysicalSize::new(target.width.max(640), target.height.max(360)));

    // Detach wgpu surface BEFORE OS destroys the HWND to prevent DX12 access violation crashes
    {
        let core_for_ev = Arc::clone(&state.core);
        let out_id_for_ev = req.output_id.clone();
        win_arc.on_window_event(move |event| {
            if matches!(
                event,
                tauri::WindowEvent::CloseRequested { .. } | tauri::WindowEvent::Destroyed
            ) {
                if let Ok(mut guard) = core_for_ev.lock() {
                    if let Some(core) = guard.as_mut() {
                        core.outputs.remove(&out_id_for_ev);
                    }
                }
            }
        });
    }

    let mut guard = state.core.lock().map_err(|_| "GPU lock poisoned".to_string())?;
    let core = guard
        .as_mut()
        .ok_or_else(|| "Native GPU engine not initialized".to_string())?;

    let surface = core
        .instance
        .create_surface(Arc::clone(&win_arc))
        .map_err(|e| format!("Failed to create wgpu DX12/Metal/Vulkan surface: {e}"))?;

    let config = wgpu::SurfaceConfiguration {
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
        format: core.surface_format,
        width: phys_size.width.max(1),
        height: phys_size.height.max(1),
        present_mode: wgpu::PresentMode::Fifo, // V-Sync locked, zero tearing
        alpha_mode: wgpu::CompositeAlphaMode::Opaque,
        view_formats: vec![],
        desired_maximum_frame_latency: 1,
    };
    surface.configure(&core.device, &config);

    core.outputs.insert(
        req.output_id,
        NativeOutputSurface {
            window: win_arc,
            surface,
            config,
        },
    );

    Ok(label)
}

#[tauri::command]
pub async fn close_native_output(
    state: State<'_, NativeGpuState>,
    output_id: String,
) -> Result<(), String> {
    let removed = {
        let mut guard = state.core.lock().map_err(|_| "GPU lock poisoned".to_string())?;
        if let Some(core) = guard.as_mut() {
            let old = core.outputs.remove(&output_id);
            if core.outputs.is_empty() {
                core.decoder_pool.stop_all();
            }
            old
        } else {
            None
        }
    };
    if let Some(old) = removed {
        let _ = old.window.close();
    }
    Ok(())
}

#[tauri::command]
pub async fn close_all_native_outputs(state: State<'_, NativeGpuState>) -> Result<usize, String> {
    let drained = {
        let mut guard = state.core.lock().map_err(|_| "GPU lock poisoned".to_string())?;
        if let Some(core) = guard.as_mut() {
            core.decoder_pool.stop_all();
            core.outputs.drain().collect::<Vec<_>>()
        } else {
            Vec::new()
        }
    };
    let mut closed = 0usize;
    for (_, out) in drained {
        if out.window.close().is_ok() {
            closed += 1;
        }
    }
    Ok(closed)
}
