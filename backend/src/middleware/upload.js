/**
 * middleware/upload.js — Multer multipart upload middleware with MIME & size limits
 */

const multer = require("multer");
const env = require("../config/env");

function createUploadMiddleware(options = {}) {
  const maxBytes = (options.maxSizeMb || env.MAX_UPLOAD_SIZE_MB) * 1024 * 1024;
  const allowedMimes = options.allowedMimes || env.ALLOWED_UPLOAD_MIMES;

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxBytes },
    fileFilter: (req, file, cb) => {
      if (!allowedMimes.includes(file.mimetype)) {
        const err = new Error(
          `Unsupported file type '${file.mimetype}'. Allowed types: ${allowedMimes.join(", ")}`
        );
        err.status = 400;
        return cb(err);
      }
      return cb(null, true);
    },
  });

  return function handleSingleFileUpload(req, res, next) {
    upload.single("file")(req, res, (err) => {
      if (!err) return next();
      if (err instanceof multer.MulterError) {
        if (err.code === "LIMIT_FILE_SIZE") {
          return res.fail(
            `File size exceeds maximum limit of ${options.maxSizeMb || env.MAX_UPLOAD_SIZE_MB} MB.`,
            413
          );
        }
        return res.fail(err.message || "File upload error.", 400);
      }
      return res.fail(err.message || "Invalid file upload.", err.status || 400);
    });
  };
}

module.exports = {
  createUploadMiddleware,
};
