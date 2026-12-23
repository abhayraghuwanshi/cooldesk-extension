fn main() {
  println!("cargo:rerun-if-env-changed=COOL_DESK_SIDECAR_PORT");
  // SkyLight.framework (used by `dock::cgs` for the private macOS Spaces
  // API — see that module's doc comment) lives under PrivateFrameworks,
  // which isn't on the linker's default framework search path.
  if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
    println!("cargo:rustc-link-search=framework=/System/Library/PrivateFrameworks");
    build_apple_intelligence();
  }

  tauri_build::build()
}

fn build_apple_intelligence() {
    use std::{env, path::PathBuf, process::Command};

    const SOURCE: &str = "apple/AppleIntelligence.swift";
    println!("cargo:rerun-if-changed={SOURCE}");
    for key in ["MACOSX_DEPLOYMENT_TARGET", "DEVELOPER_DIR", "SDKROOT"] {
        println!("cargo:rerun-if-env-changed={key}");
    }
    let output_dir: PathBuf = env::var_os("OUT_DIR").expect("Cargo OUT_DIR").into();
    let arch = env::var("CARGO_CFG_TARGET_ARCH").expect("Cargo target architecture");
    let arch = if arch == "aarch64" { "arm64" } else { &arch };
    let minimum = env::var("MACOSX_DEPLOYMENT_TARGET").unwrap_or_else(|_| "11.0".into());
    let target = format!("{arch}-apple-macosx{minimum}");

    let compiler = Command::new("xcrun")
        .args(["--sdk", "macosx", "--find", "swiftc"])
        .output()
        .expect("Find Swift compiler");
    assert!(compiler.status.success(), "Could not find the macOS Swift compiler");
    let compiler = PathBuf::from(String::from_utf8(compiler.stdout).expect("Swift compiler path").trim());
    let library = output_dir.join("libcooldesk_apple_intelligence.a");
    let status = Command::new("xcrun")
        .args(["--sdk", "macosx", "swiftc", "-parse-as-library", "-emit-library", "-static", "-O", "-target", &target])
        .arg("-module-cache-path").arg(output_dir.join("swift-cache"))
        .arg(SOURCE).arg("-o").arg(library)
        .status()
        .expect("Compile Apple Intelligence bridge");
    assert!(status.success(), "Could not compile Apple Intelligence bridge");

    let swift_libraries = compiler.parent().expect("Swift compiler directory").join("../lib/swift/macosx");
    println!("cargo:rustc-link-search=native={}", output_dir.display());
    println!("cargo:rustc-link-search=native={}", swift_libraries.display());
    println!("cargo:rustc-link-search=native=/usr/lib/swift");
    println!("cargo:rustc-link-arg=-Wl,-rpath,/usr/lib/swift");
    println!("cargo:rustc-link-lib=static=cooldesk_apple_intelligence");
}
