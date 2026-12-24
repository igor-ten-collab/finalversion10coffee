import type { Metadata } from "next"

export const metadata: Metadata = {
  robots: { index: false, follow: false, nocache: true },
}

export default function CheckoutLayout({ children }: { children: React.ReactNode }) {
  return <div className="ym-hide-content">{children}</div>
}
