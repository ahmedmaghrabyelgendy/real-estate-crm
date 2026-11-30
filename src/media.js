// Photo uploads (multer) + thumbnails (jimp, pure JS).
// On upload a 300px-wide thumbnail is generated next to the original as
// <name>-thumb.jpg; listings load thumbnails, detail pages load full images.
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const Jimp = require('jimp');

const UPLOADS_DIR = path.join(__dirname, '..', 'uploads');
const MAX_PHOTO_BYTES = 5 * 1024 * 1024; // 5MB per photo
const THUMB_WIDTH = 300;

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
    cb(null, UPLOADS_DIR);
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase() || '.jpg';
    cb(null, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`);
  },
});

function photoFilter(req, file, cb) {
  if (file.mimetype && file.mimetype.startsWith('image/')) cb(null, true);
  else cb(new Error('NOT_AN_IMAGE'));
}

const uploadPhoto = multer({
  storage,
  limits: { fileSize: MAX_PHOTO_BYTES },
  fileFilter: photoFilter,
}).single('photo');

// Generate <name>-thumb.jpg (300px wide) for an uploaded file. Returns the
// thumbnail's public URL path.
async function makeThumbnail(filePath) {
  const img = await Jimp.read(filePath);
  if (img.getWidth() > THUMB_WIDTH) img.resize(THUMB_WIDTH, Jimp.AUTO);
  const ext = path.extname(filePath);
  const thumbPath = filePath.slice(0, -ext.length) + '-thumb.jpg';
  await img.quality(80).writeAsync(thumbPath);
  return thumbPath;
}

function publicUrl(filePath) {
  return '/uploads/' + path.basename(filePath);
}

module.exports = { uploadPhoto, makeThumbnail, publicUrl, UPLOADS_DIR, MAX_PHOTO_BYTES, THUMB_WIDTH };
