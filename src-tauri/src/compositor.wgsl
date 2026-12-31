// Free-Playback Native GPU Compositor Shader (DirectX 12 / Metal / Vulkan via wgpu)

struct VertexInput {
    @location(0) pos: vec2<f32>,
    @location(1) uv: vec2<f32>,
};

struct VertexOutput {
    @builtin(position) clip_pos: vec4<f32>,
    @location(0) uv: vec2<f32>,
};

// 16-byte aligned uniform block for zero-copy bytemuck upload
struct LayerUniforms {
    // 3x3 projective homography stored as 3 vec4 columns (xyz = col, w = pad)
    h_col0: vec4<f32>,
    h_col1: vec4<f32>,
    h_col2: vec4<f32>,

    // transform: (scaleX, scaleY, offsetX, offsetY)
    transform: vec4<f32>,
    // grade: (brightness, contrast, saturation, rotation_rad)
    grade: vec4<f32>,
    // slice_rect: (x, y, w, h)
    slice_rect: vec4<f32>,
    // edge_blend: (left, right, top, bottom)
    edge_blend: vec4<f32>,
    // params0: (opacity, edge_gamma, luma_key_threshold, time_sec)
    params0: vec4<f32>,
    // params1: (output_mode, generator_type, show_grid, pad)
    params1: vec4<f32>,
    // solid_color: (r, g, b, pad)
    solid_color: vec4<f32>,
    // crop: (left, right, top, bottom) 0..0.49
    crop: vec4<f32>,
    // proc_amp: (hue_rad, gamma, gain, lift)
    proc_amp: vec4<f32>,
    // rgb_gain: (redGain, greenGain, blueGain, pad)
    rgb_gain: vec4<f32>,
};

@group(0) @binding(0) var<uniform> u: LayerUniforms;
@group(0) @binding(1) var t_source: texture_2d<f32>;
@group(0) @binding(2) var s_source: sampler;

@vertex
fn vs_main(in: VertexInput) -> VertexOutput {
    let centered = in.pos - vec2<f32>(0.5, 0.5);
    let rot = u.grade.w;
    let c = cos(rot);
    let s = sin(rot);
    let rotated = vec2<f32>(
        centered.x * c - centered.y * s,
        centered.x * s + centered.y * c
    );
    let transformed = rotated * u.transform.xy + vec2<f32>(0.5, 0.5) + u.transform.zw;

    let h = mat3x3<f32>(u.h_col0.xyz, u.h_col1.xyz, u.h_col2.xyz);
    let warped = h * vec3<f32>(transformed, 1.0);
    let norm = warped.xy / max(warped.z, 0.0001);

    let clip = vec2<f32>(norm.x * 2.0 - 1.0, 1.0 - norm.y * 2.0);
    var out: VertexOutput;
    out.clip_pos = vec4<f32>(clip, 0.0, 1.0);
    out.uv = in.uv;
    return out;
}

fn eval_generator(gen: i32, uv: vec2<f32>, t: f32) -> vec4<f32> {
    if (gen == 1) {
        return vec4<f32>(u.solid_color.rgb, 1.0);
    }
    if (gen == 2) {
        // Aurora Stage Wash
        let col_a = vec3<f32>(0.04, 0.08, 0.16);
        let col_b = vec3<f32>(0.12, 0.10, 0.30);
        let col_c = vec3<f32>(0.05, 0.45, 0.56);
        let wave = 0.5 + 0.5 * sin(uv.x * 3.1 + t * 0.65 + cos(uv.y * 2.4 - t * 0.45));
        var bg = mix(col_a, col_b, uv.y);
        bg = mix(bg, col_c, wave * 0.55);

        for (var i: i32 = 0; i < 3; i = i + 1) {
            let fi = f32(i);
            let center = vec2<f32>(
                0.25 + 0.5 * (0.5 + 0.5 * sin(t * (0.35 + fi * 0.15) + fi * 2.1)),
                0.25 + 0.5 * (0.5 + 0.5 * cos(t * (0.28 + fi * 0.13) + fi * 1.7))
            );
            let d = length((uv - center) * vec2<f32>(1.777, 1.0));
            let glow = exp(-d * d * 7.5);
            var orb = vec3<f32>(0.06, 0.72, 0.50);
            if (i == 0) { orb = vec3<f32>(0.13, 0.83, 0.93); }
            else if (i == 1) { orb = vec3<f32>(0.66, 0.33, 0.97); }
            bg = bg + orb * glow * 0.38;
        }
        return vec4<f32>(clamp(bg, vec3<f32>(0.0), vec3<f32>(1.0)), 1.0);
    }
    if (gen == 3) {
        // Stinger Pulse Rings with true Alpha
        let p = (uv - vec2<f32>(0.5, 0.5)) * vec2<f32>(1.777, 1.0);
        let r = length(p);
        var rings: f32 = 0.0;
        var acc = vec3<f32>(0.0);
        for (var i: i32 = 0; i < 6; i = i + 1) {
            let phase = fract(t * 0.55 + f32(i) / 6.0);
            let target_r = phase * 0.95;
            let band = smoothstep(0.028, 0.0, abs(r - target_r)) * (1.0 - phase);
            let hue = vec3<f32>(0.55) + vec3<f32>(0.45) * cos(6.2831 * (phase * 0.6 + vec3<f32>(0.0, 0.25, 0.5)));
            acc = acc + hue * band * 1.3;
            rings = max(rings, band);
        }
        return vec4<f32>(clamp(acc, vec3<f32>(0.0), vec3<f32>(1.0)), clamp(rings, 0.0, 1.0));
    }
    if (gen == 4) {
        // SMPTE Color Bars + moving sync pulse bar
        let idx = i32(floor(uv.x * 7.0));
        if (uv.y < 0.68) {
            var bar = vec3<f32>(0.0, 0.0, 0.75);
            if (idx == 0) { bar = vec3<f32>(0.75, 0.75, 0.75); }
            else if (idx == 1) { bar = vec3<f32>(0.75, 0.75, 0.0); }
            else if (idx == 2) { bar = vec3<f32>(0.0, 0.75, 0.75); }
            else if (idx == 3) { bar = vec3<f32>(0.0, 0.75, 0.0); }
            else if (idx == 4) { bar = vec3<f32>(0.75, 0.0, 0.75); }
            else if (idx == 5) { bar = vec3<f32>(0.75, 0.0, 0.0); }
            return vec4<f32>(bar, 1.0);
        } else if (uv.y < 0.76) {
            var sub = vec3<f32>(0.06);
            if (idx == 0) { sub = vec3<f32>(0.0, 0.0, 0.75); }
            else if (idx == 2) { sub = vec3<f32>(0.75, 0.0, 0.75); }
            else if (idx == 4) { sub = vec3<f32>(0.0, 0.75, 0.75); }
            else if (idx == 6) { sub = vec3<f32>(0.75, 0.75, 0.75); }
            return vec4<f32>(sub, 1.0);
        } else {
            let pulse_x = fract(t * 0.35);
            let is_pulse = step(abs(uv.x - pulse_x), 0.015);
            return vec4<f32>(mix(vec3<f32>(0.04, 0.05, 0.08), vec3<f32>(0.13, 0.83, 0.93), is_pulse), 1.0);
        }
    }
    if (gen == 5) {
        // 4K-Sharp Calibration Alignment Grid
        var col = vec3<f32>(0.04, 0.05, 0.08);
        let grid = abs(fract(uv * vec2<f32>(16.0, 9.0) - vec2<f32>(0.5, 0.5)) - vec2<f32>(0.5, 0.5)) / vec2<f32>(0.02, 0.02);
        let line = 1.0 - min(min(grid.x, grid.y), 1.0);
        col = mix(col, vec3<f32>(0.15, 0.65, 0.90), line * 0.45);

        let p = (uv - vec2<f32>(0.5, 0.5)) * vec2<f32>(1.777, 1.0);
        let circ = smoothstep(0.008, 0.0, abs(length(p) - 0.36));
        col = mix(col, vec3<f32>(0.95, 0.25, 0.37), circ);
        let diag = smoothstep(0.004, 0.0, min(abs(uv.x - uv.y), abs(uv.x - (1.0 - uv.y))));
        col = mix(col, vec3<f32>(0.22, 0.74, 0.97), diag * 0.7);

        let border = step(uv.x, 0.004) + step(0.996, uv.x) + step(uv.y, 0.007) + step(0.993, uv.y);
        col = mix(col, vec3<f32>(0.13, 0.83, 0.93), clamp(border, 0.0, 1.0));
        return vec4<f32>(col, 1.0);
    }
    return vec4<f32>(0.0, 0.0, 0.0, 1.0);
}

@fragment
fn fs_main(in: VertexOutput) -> @location(0) vec4<f32> {
    if (in.uv.x < u.crop.x || in.uv.x > (1.0 - u.crop.y) || in.uv.y < u.crop.z || in.uv.y > (1.0 - u.crop.w)) {
        discard;
    }
    let sliced_uv = vec2<f32>(
        u.slice_rect.x + in.uv.x * u.slice_rect.z,
        u.slice_rect.y + in.uv.y * u.slice_rect.w
    );

    let tex_color = textureSample(t_source, s_source, sliced_uv);
    let gen = i32(u.params1.y + 0.5);
    var color = tex_color;
    if (gen > 0) {
        color = eval_generator(gen, sliced_uv, u.params0.w);
    }

    // Broadcast Video Proc Amp: Gain/Lift -> RGB Gain -> Brightness/Contrast -> Gamma -> Hue -> Saturation
    var rgb = color.rgb * u.proc_amp.z + vec3<f32>(u.proc_amp.w);
    rgb = rgb * u.rgb_gain.rgb;
    rgb = rgb + vec3<f32>(u.grade.x);
    rgb = (rgb - vec3<f32>(0.5)) * u.grade.y + vec3<f32>(0.5);
    let gamma_val = max(u.proc_amp.y, 0.05);
    rgb = pow(max(rgb, vec3<f32>(0.0)), vec3<f32>(1.0 / gamma_val));
    let hue = u.proc_amp.x;
    if (abs(hue) > 0.0001) {
        let k = vec3<f32>(0.57735027);
        let cos_h = cos(hue);
        let sin_h = sin(hue);
        rgb = rgb * cos_h + cross(k, rgb) * sin_h + k * dot(k, rgb) * (1.0 - cos_h);
    }
    let luma = dot(rgb, vec3<f32>(0.2126, 0.7152, 0.0722));
    rgb = mix(vec3<f32>(luma), rgb, u.grade.z);

    // Projector soft-edge blending
    var edge_mask: f32 = 1.0;
    if (u.edge_blend.x > 0.001) { edge_mask = edge_mask * clamp(in.uv.x / u.edge_blend.x, 0.0, 1.0); }
    if (u.edge_blend.y > 0.001) { edge_mask = edge_mask * clamp((1.0 - in.uv.x) / u.edge_blend.y, 0.0, 1.0); }
    if (u.edge_blend.z > 0.001) { edge_mask = edge_mask * clamp(in.uv.y / u.edge_blend.z, 0.0, 1.0); }
    if (u.edge_blend.w > 0.001) { edge_mask = edge_mask * clamp((1.0 - in.uv.y) / u.edge_blend.w, 0.0, 1.0); }
    edge_mask = pow(edge_mask, max(u.params0.y, 0.1));

    // Optional calibration grid overlay
    if (u.params1.z > 0.5) {
        let g = abs(fract(in.uv * vec2<f32>(8.0, 6.0) - vec2<f32>(0.5, 0.5)) - vec2<f32>(0.5, 0.5)) / vec2<f32>(0.025, 0.025);
        let gl = 1.0 - min(min(g.x, g.y), 1.0);
        rgb = mix(rgb, vec3<f32>(0.13, 0.83, 0.93), gl * 0.65);
    }

    // Key & Fill alpha calculation
    var src_alpha = color.a;
    let luma_thresh = u.params0.z;
    if (luma_thresh > 0.001) {
        let raw_luma = dot(color.rgb, vec3<f32>(0.2126, 0.7152, 0.0722));
        src_alpha = src_alpha * smoothstep(luma_thresh * 0.6, luma_thresh, raw_luma);
    }
    let effective_alpha = clamp(src_alpha * u.params0.x * edge_mask, 0.0, 1.0);

    let out_mode = i32(u.params1.x + 0.5);
    if (out_mode == 2) {
        // KEY OUTPUT (Alpha Matte)
        return vec4<f32>(vec3<f32>(effective_alpha), effective_alpha);
    } else if (out_mode == 3) {
        // INVERTED KEY OUTPUT
        let inv = 1.0 - effective_alpha;
        return vec4<f32>(vec3<f32>(inv), 1.0);
    }

    // STANDARD / FILL OUTPUT
    rgb = rgb * edge_mask;
    return vec4<f32>(clamp(rgb, vec3<f32>(0.0), vec3<f32>(1.0)), effective_alpha);
}
