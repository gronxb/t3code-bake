//! For scripts/compare-highlights.mts: each line of the input is a language id and a file, each line
//! of the output the records of that file, or `null`.
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let (language, file) = line.split_once(' ').unwrap();
        let source = std::fs::read_to_string(file).unwrap();
        match highlights_c::tokenize(&source, language.parse().unwrap()) {
            Some(records) => {
                let words: Vec<_> = records.iter().map(u32::to_string).collect();
                println!("{}", words.join(","));
            }
            None => println!("null"),
        }
    }
}
