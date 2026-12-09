const fs = require("fs");
const { callMl, callMlMultipart } = require("../services/mlService");

const proxy = (path) => async (req, res) => {
  try {
    const result = await callMl(path, req.body);
    res.json(result);
  } catch (error) {
    console.error(`ML proxy ${path} error:`, error.message);
    res.status(error.status || 502).json({ message: error.message, detail: error.detail, certainty: "unknown" });
  }
};

const damageAnalysis = async (req, res) => {
  const preFile = req.files?.pre_image?.[0];
  const postFile = req.files?.post_image?.[0];
  const cleanup = () => {
    [preFile?.path, postFile?.path].forEach((p) => {
      if (p) fs.unlink(p, () => {});
    });
  };
  try {
    if (!preFile || !postFile) {
      cleanup();
      return res.status(400).json({ message: "Both pre_image and post_image files are required" });
    }
    const formData = new FormData();
    formData.append("pre_image", new Blob([fs.readFileSync(preFile.path)], { type: preFile.mimetype || "image/png" }), preFile.originalname || "pre.png");
    formData.append("post_image", new Blob([fs.readFileSync(postFile.path)], { type: postFile.mimetype || "image/png" }), postFile.originalname || "post.png");
    for (const key of ["hazard_type", "bbox", "min_lat", "min_lon", "max_lat", "max_lon", "padding_px", "cell_size_m"]) {
      if (req.body?.[key] !== undefined && req.body[key] !== "") {
        formData.append(key, typeof req.body[key] === "string" ? req.body[key] : JSON.stringify(req.body[key]));
      }
    }
    const result = await callMlMultipart("/damage-analysis", formData);
    res.json(result);
  } catch (error) {
    console.error("ML proxy /damage-analysis error:", error.message);
    res.status(error.status || 502).json({ message: error.message, detail: error.detail, certainty: "unknown" });
  } finally {
    cleanup();
  }
};

module.exports = {
  damageAnalysis,
  rescuePlan: proxy("/rescue-plan"),
  route: proxy("/route"),
  allocate: proxy("/allocate"),
};
