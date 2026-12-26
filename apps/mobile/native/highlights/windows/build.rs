//! Compiles modules/t3-highlights, as its CMakeLists.txt and podspec do for upstream's app.
use std::path::Path;

fn main() {
    let module = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../modules/t3-highlights");
    let mut build = cc::Build::new();
    for include in ["cpp", "Vendor", "Vendor/highlights", "Vendor/wasm2c"] {
        build.include(module.join(include));
    }
    for source in [
        "cpp/t3_highlights.c",
        "Vendor/highlights/highlights.c",
        "Vendor/wasm2c/wasm-rt-impl.c",
        "Vendor/wasm2c/wasm-rt-mem-impl.c",
    ] {
        build.file(module.join(source));
    }
    build
        // Plain memory with bounds checks: no signal handlers next to the app's own.
        .define("WASM_RT_USE_MMAP", "0")
        .define("WASM_RT_MEMCHECK_BOUNDS_CHECK", "1")
        .define("WASM_RT_SKIP_SIGNAL_RECOVERY", "1")
        // Generated code, several times slower without optimization: also in debug builds.
        .opt_level(2)
        .warnings(false)
        .compile("highlights_c");
    println!("cargo::rerun-if-changed={}", module.join("cpp").display());
    println!("cargo::rerun-if-changed={}", module.join("Vendor").display());
}
