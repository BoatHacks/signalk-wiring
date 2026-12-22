// Where the app runs. The standalone site (plan 0051) has no SignalK server,
// so everything that needs live data is left out there.
export const isStandalone = () => globalThis.wiringStandalone === true
