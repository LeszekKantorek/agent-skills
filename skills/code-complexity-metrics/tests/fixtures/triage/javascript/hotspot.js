// triage fixture: hotspot (most of the difficulty sits in one nested ternary expression)
function shippingCost(weight, zone, express, member, fragile) {
  const base = 5;
  const handling = fragile ? 3 : 0;
  const cost = weight > 20
    ? (zone > 3
      ? (express
        ? (member ? (fragile ? 38 : 40) : 55)
        : (fragile && !member || zone > 5 && express ? 35 : 28))
      : (express && (member || fragile)
        ? 30
        : (express || fragile && zone > 1 || member && weight > 40 ? 22 : 15)))
    : (weight > 5
      ? (zone > 3 && !member || express && fragile ? 18 : (zone > 1 ? 12 : 9))
      : 6);
  return base + handling + cost;
}

module.exports = { shippingCost };
