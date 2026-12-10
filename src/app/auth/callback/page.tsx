import type { Metadata } from "next";
import { AuthLanding } from "@/components/auth/AuthLanding";

export const metadata: Metadata = { title: "Signing in — Onyx", robots: { index: false } };

export default function Page() {
  return <AuthLanding mode="callback" />;
}
