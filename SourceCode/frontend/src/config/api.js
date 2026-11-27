import axios from "axios";

export const API_URL = import.meta.env.VITE_API_URL;

//   axios setup
 export const axiosInstance = axios.create({
  baseURL: API_URL,
  headers: {
    "Content-Type": "application/json",
  },
});

axiosInstance.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem("token");

    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }

    return config;
  },
  (error) => Promise.reject(error)
);

// When the server says the session is over (expired token, logged out, account
// disabled) go back to the login page instead of showing errors on every
// screen. Other 401s (such as a wrong signing key) are left to the screen.
axiosInstance.interceptors.response.use(
  (response) => response,
  (error) => {
    if (
      error.response?.status === 401 &&
      error.response?.data?.code === "SESSION_INVALID" &&
      localStorage.getItem("token")
    ) {
      localStorage.clear();
      window.location.assign("/");
    }
    return Promise.reject(error);
  }
);
