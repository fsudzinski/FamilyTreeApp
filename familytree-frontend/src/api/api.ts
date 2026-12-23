import axios from "axios";

export const api = axios.create({
    // In production the API serves the app itself, so the relative "/api" is all that's needed.
    baseURL: import.meta.env.VITE_API_URL || "/api",
    headers: {
        "Content-Type": "application/json",
    },
    withCredentials: true
});
