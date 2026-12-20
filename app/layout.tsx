import "@fontsource-variable/inter";
import "leaflet/dist/leaflet.css";
import "./style.css";
import "@fontsource-variable/manrope";
import "./light.css";
export const metadata = {
  title: "Aegis Winter · Relief Operations",
  description: "Plan winter blanket deliveries across Delhi.",
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
