'use strict';

// Access-token store — singleton in-memory.
//
// Pse jo localStorage: çdo skript XSS-i mund të lexojë localStorage. Refresh-token
// është tashmë i mbrojtur me httpOnly cookie (jo i aksesueshëm nga JS); access-token
// 15-minutësh në localStorage ishte fyti i mbetur i ekspozimit. Tani access-token
// rri vetëm te variable JS — pastrohet automatikisht kur tab-i mbyllet/reload-on,
// dhe rivendoset nga /auth/refresh që përdor cookie-n e padepërtueshme.
//
// Pse modul singleton (jo React state): interceptor-i i axios nuk është komponent
// React, s'mund të thirrë hooks. Ky modul është leaf — pa import-e cirkulare.

let accessToken = null;

export function getAccessToken() {
  return accessToken;
}

export function setAccessToken(token) {
  accessToken = token || null;
}

export function clearAccessToken() {
  accessToken = null;
}
