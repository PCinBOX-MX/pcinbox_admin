"use client";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import {
  homePathForRole,
  isPathAllowedForRole,
  readAdminRole,
} from "../constants/permissions";

export default function useProtectedRoute(pathname: string) {
  const router = useRouter();

  useEffect(() => {
    const token = localStorage.getItem("token");

    if (!token) {
      // si no hay token, redirige a login
      router.replace("/features/auth/Login");
    } else {
      // si hay token y estás en login o register, redirige a home
      const role = readAdminRole();
      if ((pathname === "/features/auth/Login" || pathname == "/") && token) {
        router.replace(homePathForRole(role));
      } else if (!isPathAllowedForRole(role, pathname)) {
        // El cajero no puede abrir otros módulos del panel.
        router.replace(homePathForRole(role));
      }
    }
  }, [router, pathname]);
}
