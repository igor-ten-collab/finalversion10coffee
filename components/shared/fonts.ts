import localFont from "next/font/local"

export const googleSans = localFont({
  src: [
    {
      path: "../../public/fonts/GoogleSans-Regular.ttf",
      weight: "100 400",
      style: "normal",
    },
    {
      path: "../../public/fonts/GoogleSans-Medium.ttf",
      weight: "500 900",
      style: "normal",
    },
  ],
  variable: "--font-google-sans",
  display: "swap",
})
