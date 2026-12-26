//! For scripts/compare-highlights.mts: each line of the input is a language id and a file, each line
//! of the output how many records that file has and a hash of them (FNV-1a), or `null`.
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let (language, file) = line.split_once(' ').unwrap();
        let source = std::fs::read_to_string(file).unwrap();
        match highlights_c::tokenize(&source, language.parse().unwrap()) {
            Some(records) => {
                let hash = records
                    .iter()
                    .fold(0x811c_9dc5_u32, |hash, record| (hash ^ record).wrapping_mul(0x0100_0193));
                println!("{} {hash}", records.len());
            }
            None => println!("null"),
        }
    }
}
