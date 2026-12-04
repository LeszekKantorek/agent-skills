// triage fixture: hotspot (most of the difficulty sits in one nested conditional expression)
pub fn shipping_cost(weight: u32, zone: u8, express: bool, member: bool, fragile: bool) -> u32 {
    let base = 5;
    let handling = if fragile { 3 } else { 0 };
    let cost = if weight > 20 {
        if zone > 3 {
            if express {
                if member { if fragile { 38 } else { 40 } } else { 55 }
            } else if fragile && !member || zone > 5 && express {
                35
            } else {
                28
            }
        } else if express && (member || fragile) {
            30
        } else if express || fragile && zone > 1 || member && weight > 40 {
            22
        } else {
            15
        }
    } else if weight > 5 {
        if zone > 3 && !member || express && fragile {
            18
        } else if zone > 1 {
            12
        } else {
            9
        }
    } else {
        6
    };
    base + handling + cost
}
