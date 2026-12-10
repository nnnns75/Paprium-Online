#!/bin/bash
# Compile l'appli pour Windows (x86_64-pc-windows-gnu, llvm-mingw), à lancer dans le SDK de Type X (sdk.sh).
set -e
A=$HOME/Downloads/paprium-online/app; W=$HOME/Downloads/typex-build/wintool
export RUSTUP_HOME=$W/rustup-home CARGO_HOME=$W/rustup PATH=$W/rustup/bin:$W/llvm-mingw/bin:$PATH CARGO_TARGET_DIR=$A/src-tauri/target
export CARGO_TARGET_X86_64_PC_WINDOWS_GNU_RUSTFLAGS="-L $W/stub" CARGO_TARGET_X86_64_PC_WINDOWS_GNU_LINKER=x86_64-w64-mingw32-clang CC_x86_64_pc_windows_gnu=x86_64-w64-mingw32-clang \
  CXX_x86_64_pc_windows_gnu=x86_64-w64-mingw32-clang++ AR_x86_64_pc_windows_gnu=llvm-ar RC_x86_64_pc_windows_gnu=x86_64-w64-mingw32-windres
cd $A
npx tauri build --target x86_64-pc-windows-gnu --no-bundle 2>&1 | grep -E '^(error|warning)|-->|Finished|Built'
ls -la $A/src-tauri/target/x86_64-pc-windows-gnu/release/*.exe $A/src-tauri/target/x86_64-pc-windows-gnu/release/*.dll 2>/dev/null
