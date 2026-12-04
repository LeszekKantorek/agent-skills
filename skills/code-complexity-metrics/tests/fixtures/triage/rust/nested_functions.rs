// triage fixture: nested-functions (closures inside closures carry the control flow)
pub fn reconcile(batches: &[Vec<i64>], limit: i64, strict: bool) -> Vec<i64> {
    let settle = |batch: &Vec<i64>| {
        let clamp = |v: i64| {
            if v > limit {
                limit
            } else if v < -limit {
                -limit
            } else {
                v
            }
        };
        let adjust = |value: i64| {
            if value % 2 == 0 {
                clamp(value / 2)
            } else {
                let probe = |w: i64| {
                    if w > 0 && !strict {
                        clamp(w * 3 + 1)
                    } else if w > 0 {
                        clamp(w)
                    } else {
                        let flip = |z: i64| if z < -limit { limit } else { -z };
                        flip(w)
                    }
                };
                probe(value)
            }
        };
        batch
            .iter()
            .filter(|v| {
                if **v == 0 {
                    false
                } else {
                    let keep = |x: i64| x.abs() <= limit * 4 || !strict;
                    keep(**v)
                }
            })
            .map(|v| adjust(*v))
            .collect::<Vec<i64>>()
    };
    let mut result = Vec::new();
    for batch in batches {
        for v in settle(batch) {
            if v != 0 {
                result.push(v);
            }
        }
    }
    result
}
