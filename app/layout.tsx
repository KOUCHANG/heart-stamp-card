import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "ハートスタンプカード",
  description: "画像にハートのスタンプを押して、QRコードごと保存できるスタンプカード作成ツール。",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="ja">
      <body>{children}</body>
    </html>
  );
}
