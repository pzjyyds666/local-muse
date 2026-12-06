import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Local Muse · 本地 AI 伙伴",
  description: "安静、温暖、可持续跟进你兴趣与目标的本地个人 AI 伙伴",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN">
      <body className="min-h-screen bg-[#FAF8F5] text-[#24201C] antialiased">
        {children}
      </body>
    </html>
  );
}
