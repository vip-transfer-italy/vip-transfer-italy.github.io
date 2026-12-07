import Script from "next/script";

/** GA4 и Meta Pixel подключаются только если ID заданы в .env */
export function Analytics({ ga4, pixel }: { ga4?: string; pixel?: string }) {
  const safe = (s?: string) => (s && /^[A-Za-z0-9-]+$/.test(s) ? s : "");
  const g = safe(ga4);
  const p = safe(pixel);
  return (
    <>
      {g && (
        <>
          <Script src={`https://www.googletagmanager.com/gtag/js?id=${g}`} strategy="afterInteractive" />
          <Script id="ga4" strategy="afterInteractive">
            {`window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','${g}');`}
          </Script>
        </>
      )}
      {p && (
        <Script id="fbpixel" strategy="afterInteractive">
          {`!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');fbq('init','${p}');fbq('track','PageView');`}
        </Script>
      )}
    </>
  );
}
