import Script from "next/script"
import { googleSans } from "./fonts"
import { ContactWidget } from "@/components/shared/contact-widget"
import { Toaster } from "@/components/ui/sonner"
import { TooltipProvider } from "@/components/ui/tooltip"
import { ShopMetrika } from "@/components/shop/shop-metrika"
import { MetrikaPixel } from "@/components/shared/metrika-pixel"
import { SHOP_COUNTER, SITE_COUNTER } from "@/lib/shop-metrika"
import { SHOP_HOST } from "@/lib/request-hostname"
import "@/app/globals.css"

function MainSiteMetrika() {
  return (
    <Script
      id="yandex-metrika"
      strategy="afterInteractive"
      dangerouslySetInnerHTML={{
        __html: `
          if (location.hostname !== '${SHOP_HOST}') {
            (function(m,e,t,r,i,k,a){
              m[i]=m[i]||function(){(m[i].a=m[i].a||[]).push(arguments)};
              m[i].l=1*new Date();
              for (var j = 0; j < document.scripts.length; j++) {if (document.scripts[j].src === r) { return; }}
              k=e.createElement(t),a=e.getElementsByTagName(t)[0],k.async=1,k.src=r,a.parentNode.insertBefore(k,a)
            })(window, document,'script','https://mc.yandex.ru/metrika/tag.js','ym');
            ym(${SITE_COUNTER}, 'init', {clickmap:true, referrer: document.referrer, url: location.href, accurateTrackBounce:true, trackLinks:true});
          }
        `,
      }}
    />
  )
}

export function HtmlWrapper({
  children,
  contactWidget = true,
  shopMetrika = false,
}: {
  children: React.ReactNode
  contactWidget?: boolean
  shopMetrika?: boolean
}) {
  return (
    <html lang="ru">
      <head>
        <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
      </head>
      <body className={`${googleSans.variable} font-[family-name:var(--font-google-sans)] antialiased`}>
        <MetrikaPixel src={`https://mc.yandex.ru/watch/${shopMetrika ? SHOP_COUNTER : SITE_COUNTER}`} />
        <TooltipProvider>
          {children}
          {contactWidget && <ContactWidget />}
        </TooltipProvider>
        <Toaster position="top-right" richColors duration={2000} />
        {shopMetrika ? <ShopMetrika /> : <MainSiteMetrika />}
      </body>
    </html>
  )
}
