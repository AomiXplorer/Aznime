import { timingSafeEqualString } from "@/lib/maintenance";
import { jsonResponse } from "@/lib/auth/http";
import {
  deliverPushQueue,
  firebaseConfigured,
} from "@/lib/mobile/notifications";
import { pollNewReleases } from "@/lib/mobile/releases";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
export async function GET(r: Request) {
  const s = process.env.CRON_SECRET?.trim();
  if (
    !s ||
    !timingSafeEqualString(r.headers.get("authorization") || "", "Bearer " + s)
  )
    return jsonResponse({ error: "Unauthorized" }, 401);
  if (!firebaseConfigured())
    return jsonResponse({ error: "Firebase FCM belum dikonfigurasi." }, 503);
  try {
    return jsonResponse({
      ...(await pollNewReleases()),
      ...(await deliverPushQueue()),
    });
  } catch {
    return jsonResponse({ error: "Pekerjaan notifikasi belum berhasil." }, 503);
  }
}
