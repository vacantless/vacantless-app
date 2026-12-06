import { ImageResponse } from "next/og";

// S857b: the picture a shared vacantless.com link shows. Words are the
// homepage Hero headline and its free-plan line (app/page.tsx). ImageResponse
// cannot read CSS variables, so the hex values are app/globals.css
// --color-primary (#17362f) and --color-accent-strong (#176044).
export const alt = "Vacantless - Every renter answered and booked. You only show up.";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpengraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          padding: "72px 88px",
          background: "#17362f",
          color: "#ffffff",
        }}
      >
        <div style={{ display: "flex", fontSize: 40, fontWeight: 700, color: "#9fd8bf", marginBottom: 28 }}>
          Vacantless
        </div>
        <div style={{ display: "flex", flexDirection: "column", fontSize: 76, fontWeight: 800, lineHeight: 1.05 }}>
          <div style={{ display: "flex" }}>Every renter answered</div>
          <div style={{ display: "flex" }}>and booked.</div>
          <div style={{ display: "flex" }}>You only show up.</div>
        </div>
        <div
          style={{
            display: "flex",
            alignSelf: "flex-start",
            marginTop: 40,
            padding: "14px 28px",
            borderRadius: 12,
            background: "#176044",
            fontSize: 36,
            fontWeight: 700,
          }}
        >
          Free for one rental.
        </div>
      </div>
    ),
    { ...size },
  );
}
