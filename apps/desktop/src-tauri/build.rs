// SPDX-License-Identifier: GPL-3.0-or-later

fn main() {
    // The fine map data beside the program (docs/adr/0081), which the page's
    // build puts there. Tauri wants the folder to exist, also when only the
    // Rust code is built or tested.
    std::fs::create_dir_all("../dist/maps").expect("make apps/desktop/dist/maps");
    tauri_build::build()
}
