// triage fixture: deep-nesting (control flow nested several levels deep)
pub fn count_matches(grid: &[Vec<Vec<i32>>], low: i32, high: i32, skip_zero: bool) -> usize {
    let mut count = 0;
    for layer in grid {
        if !layer.is_empty() {
            for row in layer {
                if row.len() > 1 {
                    for &cell in row {
                        if cell >= low {
                            if cell <= high {
                                if skip_zero {
                                    if cell != 0 {
                                        match cell % 3 {
                                            0 => {
                                                if cell > 10 {
                                                    count += 2;
                                                } else {
                                                    count += 1;
                                                }
                                            }
                                            _ => count += 1,
                                        }
                                    }
                                } else {
                                    count += 1;
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    count
}
