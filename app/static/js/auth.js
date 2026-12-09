/* auth.js — authentication API calls and login/register view switching */
import { request } from "./api.js";

export function getMe() {
  return request("/api/auth/me");
}

export function login(email, password) {
  return request("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
}

export function register(name, email, password) {
  return request("/api/auth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, email, password }),
  });
}

export function demoLogin() {
  return request("/api/auth/demo", { method: "POST" });
}

export function logout() {
  return request("/api/auth/logout", { method: "POST" });
}
