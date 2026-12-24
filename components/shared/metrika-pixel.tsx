export function MetrikaPixel({ src }: { src: string }) {
  return (
    <noscript>
      <div>
        {/* A tracking pixel must go directly to the counter, without Next image optimization. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} style={{ position: "absolute", left: -9999 }} alt="" />
      </div>
    </noscript>
  )
}
