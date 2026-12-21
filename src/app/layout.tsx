import type { Metadata } from "next";
import { Inter, JetBrains_Mono, Newsreader } from "next/font/google";
import { buildThemeInitScript, DEFAULT_THEME } from "@/lib/ui/theme";
import "./globals.css";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin", "vietnamese"],
  display: "swap",
});

const newsreader = Newsreader({
  variable: "--font-newsreader",
  subsets: ["latin", "vietnamese"],
  style: ["normal", "italic"],
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  variable: "--font-jetbrains-mono",
  subsets: ["latin", "vietnamese"],
  display: "swap",
});

const SITE_TITLE = "MindAtlas — Editorial Knowledge Studio";
const SITE_DESCRIPTION =
  "Biến tài liệu PDF, slide PPTX và bản scan OCR thành bản đồ tri thức trực quan — hỗ trợ đối chiếu đa tài liệu (Cross-Atlas) và kiểm chứng trích dẫn nguồn hai chiều.";

export const metadata: Metadata = {
  metadataBase: new URL("https://mind-atlas-topaz.vercel.app"),
  applicationName: "MindAtlas",
  title: SITE_TITLE,
  description: SITE_DESCRIPTION,
  openGraph: {
    type: "website",
    url: "/",
    siteName: "MindAtlas",
    locale: "vi_VN",
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
  },
  twitter: {
    card: "summary_large_image",
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
  },
};

const THEME_INIT_SCRIPT = buildThemeInitScript();

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="vi"
      data-theme={DEFAULT_THEME}
      suppressHydrationWarning
      className={`${inter.variable} ${newsreader.variable} ${jetbrainsMono.variable} h-full antialiased`}
    >
      <head>
        <meta name="color-scheme" content="light dark" />
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="min-h-full bg-surface-void text-text-primary font-sans selection:bg-accent-amber-soft selection:text-text-primary">
        {children}
      </body>
    </html>
  );
}
