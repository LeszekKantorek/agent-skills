// triage fixture: nested-functions (callbacks inside callbacks carry the control flow)
function reconcile(batches, limit, strict) {
  const settle = function (batch) {
    const clamp = (v) => {
      if (v > limit) return limit;
      if (v < -limit) return -limit;
      return v;
    };
    const adjust = (value) => {
      if (value % 2 === 0) {
        return clamp(value / 2);
      }
      const probe = (w) => {
        if (w > 0 && !strict) {
          return clamp(w * 3 + 1);
        } else if (w > 0) {
          return clamp(w);
        }
        const flip = (z) => {
          if (z < -limit) return limit;
          return -z;
        };
        return flip(w);
      };
      return probe(value);
    };
    return batch
      .filter((v) => {
        if (v === 0) {
          return false;
        }
        const keep = (x) => Math.abs(x) <= limit * 4 || !strict;
        return keep(v);
      })
      .map((v) => adjust(v));
  };
  const result = [];
  batches.forEach((batch) => {
    settle(batch).forEach((v) => {
      if (v !== 0) {
        result.push(v);
      }
    });
  });
  return result;
}

module.exports = { reconcile };
