export const maxImages = 4;
const longestSide = 1568, // readable for Claude without a high token cost
  maxCharacters = 1500000;

// Redrawing also drops hidden photo details such as the location.
export async function prepareImage(file) {
  if (file.size > 30 * 1024 * 1024) throw Error("Choose a picture smaller than 30 MB.");
  const bitmap = await createImageBitmap(file).catch(() => {
    throw Error("This picture cannot be opened here. Save it as JPEG or PNG and try again.");
  });
  const scale = Math.min(1, longestSide / Math.max(bitmap.width, bitmap.height)),
    canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d");
  context.fillStyle = "white";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  // PNG keeps screenshots sharp. Photos are smaller as JPEG.
  const tries = [["image/jpeg", 0.88], ["image/jpeg", 0.7], ["image/jpeg", 0.45]];
  if (file.type === "image/png") tries.unshift(["image/png"]);
  for (const [media_type, quality] of tries) {
    const data = canvas.toDataURL(media_type, quality).split(",")[1];
    if (data && data.length <= maxCharacters) return { media_type, data };
  }
  throw Error("This picture is too detailed to send. Crop it and try again.");
}
export const imageUrl = ({ media_type, data }) => "data:" + media_type + ";base64," + data;
