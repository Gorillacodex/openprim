export const bad = (poll: () => void) => window.setInterval(poll, 1000);
