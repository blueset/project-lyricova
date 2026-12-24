import { NotFoundClient } from "@/components/public/NotFound";
import { siteName } from "@/utils/consts";
import PublicLayout, { metadata as publicMetadata } from "./(public)/layout";

export { viewport } from "./(public)/layout";

export const metadata = {
  ...publicMetadata,
  title: `Page not found – ${siteName}`,
};

export default function GlobalNotFound() {
  return (
    <PublicLayout>
      <NotFoundClient />
    </PublicLayout>
  );
}
