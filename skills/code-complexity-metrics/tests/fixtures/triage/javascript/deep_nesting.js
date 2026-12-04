// triage fixture: deep-nesting (control flow nested several levels deep)
function countMatches(grid, low, high, skipZero) {
  let count = 0;
  for (const layer of grid) {
    if (layer.length > 0) {
      for (const row of layer) {
        if (row.length > 1) {
          for (const cell of row) {
            if (cell >= low) {
              if (cell <= high) {
                if (skipZero) {
                  if (cell !== 0) {
                    switch (cell % 3) {
                      case 0:
                        if (cell > 10) {
                          count += 2;
                        } else {
                          count += 1;
                        }
                        break;
                      default:
                        count += 1;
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
  return count;
}

module.exports = { countMatches };
