export function optimizedAppwriteImageUrl(value: string, width = 640, height = 640) {
  // The current Appwrite plan blocks image transformations on `/preview`.
  // Keep the public `/view` URL and let the browser size the image with CSS.
  // The parameters remain in the signature so existing callers do not need
  // to change and future image-CDN optimization can be added in one place.
  void width;
  void height;
  return value;
}
