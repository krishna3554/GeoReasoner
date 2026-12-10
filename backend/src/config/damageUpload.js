const multer = require("multer");
const path = require("path");
const fs = require("fs");

const uploadDirectory = path.join(__dirname, "../../uploads/damage-analysis");

if (!fs.existsSync(uploadDirectory)) {
  fs.mkdirSync(uploadDirectory, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, uploadDirectory);
  },
  filename: (req, file, cb) => {
    const extension = path.extname(file.originalname) || ".png";
    const filename = `${file.fieldname}-${Date.now()}-${Math.round(Math.random() * 1e9)}${extension}`;
    cb(null, filename);
  },
});

const fileFilter = (req, file, cb) => {
  if (["pre_metadata", "post_metadata"].includes(file.fieldname)) {
    return path.extname(file.originalname).toLowerCase() === ".json" ? cb(null, true) : cb(new Error("xBD metadata must be JSON"), false);
  }
  const allowedTypes = ["image/jpeg", "image/png", "image/webp", "image/tiff"];
  const tiff = [".tif", ".tiff"].includes(path.extname(file.originalname).toLowerCase());
  if (allowedTypes.includes(file.mimetype) || (tiff && ["application/octet-stream", "image/geotiff"].includes(file.mimetype))) {
    cb(null, true);
  } else {
    cb(new Error("Only JPG, PNG, WEBP and TIFF images are allowed"), false);
  }
};

const damageUpload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: 25 * 1024 * 1024,
  },
});

module.exports = damageUpload;
