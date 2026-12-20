import type { Metadata, Viewport } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages } from "next-intl/server";
import "./globals.css";
import { adTagConfig, adTagsOn } from "@/lib/ad-conversions";
import { MarketingTags } from "@/components/ad-tags";
import { SiteAnalytics } from "@/components/site-analytics";
import { ShareSwRegister } from "@/components/share-sw-register";
import { CarryHashCatcher } from "@/components/carry-hash-catcher";
import { CARRY_HASH_INLINE } from "@/lib/tool-carry";

export const metadata: Metadata = {
  // S857b: makes the link preview picture an absolute address.
  metadataBase: new URL("https://www.vacantless.com"),
  title: "Vacantless",
  description: "Rental leasing software for landlords and property managers.",
  // S802: opened from the iPhone home screen, it runs full screen like an app.
  appleWebApp: { capable: true, title: "Vacantless", statusBarStyle: "default" },
};

export const viewport: Viewport = { themeColor: "#176044" };

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const locale = await getLocale();
  const messages = await getMessages();
  // S723: ad tags on marketing pages only, and only once configured.
  const adCfg = adTagConfig(process.env);

  return (
    <html lang={locale}>
      <body className="min-h-screen">
        {/* S879b: a free form in the sign-up link's # part leaves the address bar before any tag loads. */}
        <script dangerouslySetInnerHTML={{ __html: CARRY_HASH_INLINE }} />
        <CarryHashCatcher />
        <NextIntlClientProvider locale={locale} messages={messages}>
          {children}
        </NextIntlClientProvider>
        {adTagsOn(adCfg) && <MarketingTags cfg={adCfg} />}
        <SiteAnalytics />
        <ShareSwRegister />
      </body>
    </html>
  );
}
