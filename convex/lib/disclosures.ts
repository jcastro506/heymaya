/** Pure: a caption that discloses a paid post (#ad, #sponsored, "paid partnership"…). */
export function isAdCaption(caption: string | null | undefined): boolean {
  return /(^|\s)#(ad|ads|sponsored|partner|paidpartnership|brandpartner|gifted|collab)\b|paid partnership|\bsponsored by\b/i.test(
    caption ?? "",
  );
}
