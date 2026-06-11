// Weapon definitions (client side). Damage/prices must stay in sync with server.js WEAPONS table.
export const WEAPONS = {
  knife: {
    name: 'Knife', slot: 3, price: 0, dmg: 40, headMul: 2,
    auto: false, rpm: 90, mag: Infinity, reserve: Infinity, reload: 0,
    spread: 0, range: 2.2, melee: true,
    model: { len: 0.35, w: 0.03, h: 0.08, color: 0xb9c2cc },
    sound: 'swing'
  },
  glock: {
    name: 'Glock-18', slot: 2, price: 0, dmg: 26, headMul: 4,
    auto: false, rpm: 400, mag: 20, reserve: 120, reload: 2.2,
    spread: 0.012, recoil: 0.008, range: 200,
    model: { len: 0.28, w: 0.045, h: 0.12, color: 0x3a3f45 },
    sound: 'pistol'
  },
  usp: {
    name: 'USP-S', slot: 2, price: 0, dmg: 30, headMul: 4,
    auto: false, rpm: 352, mag: 12, reserve: 100, reload: 2.2,
    spread: 0.010, recoil: 0.009, range: 200,
    model: { len: 0.34, w: 0.045, h: 0.12, color: 0x2a2e33 },
    sound: 'pistol'
  },
  deagle: {
    name: 'Desert Eagle', slot: 2, price: 700, dmg: 53, headMul: 4,
    auto: false, rpm: 267, mag: 7, reserve: 35, reload: 2.2,
    spread: 0.011, recoil: 0.035, range: 250,
    model: { len: 0.32, w: 0.055, h: 0.14, color: 0x8d9499 },
    sound: 'deagle'
  },
  ak47: {
    name: 'AK-47', slot: 1, price: 2700, dmg: 36, headMul: 4,
    auto: true, rpm: 600, mag: 30, reserve: 90, reload: 2.5,
    spread: 0.009, recoil: 0.012, range: 300,
    model: { len: 0.85, w: 0.055, h: 0.16, color: 0x6e4a26 },
    sound: 'rifle'
  },
  m4a4: {
    name: 'M4A4', slot: 1, price: 3100, dmg: 33, headMul: 4,
    auto: true, rpm: 666, mag: 30, reserve: 90, reload: 3.1,
    spread: 0.008, recoil: 0.010, range: 300,
    model: { len: 0.82, w: 0.05, h: 0.15, color: 0x39414a },
    sound: 'rifle'
  },
  awp: {
    name: 'AWP', slot: 1, price: 4750, dmg: 115, headMul: 4,
    auto: false, rpm: 41, mag: 10, reserve: 30, reload: 3.7,
    spread: 0.05, spreadScoped: 0.0006, recoil: 0.06, range: 500, scoped: true,
    model: { len: 1.1, w: 0.06, h: 0.17, color: 0x4a5a36 },
    sound: 'awp'
  },
  hegrenade: {
    name: 'HE Grenade', slot: 4, price: 300,
    model: { len: 0.12, w: 0.09, h: 0.12, color: 0x35502e },
    sound: null
  }
};

export const BUY_LIST = [
  { key: '1', w: 'deagle' },
  { key: '2', w: 'ak47' },
  { key: '3', w: 'm4a4' },
  { key: '4', w: 'awp' },
  { key: '5', w: 'hegrenade' }
];
