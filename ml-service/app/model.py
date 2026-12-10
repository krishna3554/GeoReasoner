"""Stage-1 Bi-Temporal ResNet-18 damage classifier."""

from pathlib import Path
from typing import Dict, List, Optional, Tuple

from PIL import Image
import torch
import torch.nn as nn
from torchvision import models, transforms

from app.certainty import confidence_to_certainty

DEFAULT_MODEL_PATH = Path(__file__).resolve().parent.parent / "models" / "damage_model_best.pt"

_PREPROCESS = transforms.Compose(
    [
        transforms.Resize((256, 256)),
        transforms.ToTensor(),
        transforms.Normalize(
            mean=[0.485, 0.456, 0.406],
            std=[0.229, 0.224, 0.225],
        ),
    ]
)


class BiTemporalDamageNet(nn.Module):
    """Shared-weight ResNet-18 bi-temporal damage classification network."""

    def __init__(self, num_classes: int = 4):
        super().__init__()
        backbone = models.resnet18(weights=None)
        self.encoder = nn.Sequential(*list(backbone.children())[:-1])
        self.classifier = nn.Sequential(
            nn.Linear(1024, 256),
            nn.ReLU(),
            nn.Dropout(0.3),
            nn.Linear(256, num_classes),
        )

    def forward(self, pre: torch.Tensor, post: torch.Tensor) -> torch.Tensor:
        f_pre = self.encoder(pre).flatten(1)
        f_post = self.encoder(post).flatten(1)
        fused = torch.cat([f_pre, f_post], dim=1)
        return self.classifier(fused)


class DamageModelRunner:
    """Loads the pretrained checkpoint once and runs per-patch inference."""

    def __init__(self, model_path: Optional[Path] = None, device: Optional[str] = None):
        self.model_path = Path(model_path or DEFAULT_MODEL_PATH)
        self.device = torch.device(device or ("cuda" if torch.cuda.is_available() else "cpu"))
        self.model, self.class_names, self.metadata = self._load_checkpoint()

    def _load_checkpoint(self) -> Tuple[BiTemporalDamageNet, List[str], Dict]:
        if not self.model_path.exists():
            raise FileNotFoundError(f"Checkpoint not found at {self.model_path}")

        ckpt = torch.load(str(self.model_path), map_location=self.device, weights_only=True)
        class_names = list(ckpt["class_names"])
        model = BiTemporalDamageNet(num_classes=len(class_names))
        model.load_state_dict(ckpt["model_state"])
        model.to(self.device)
        model.eval()

        metadata = {
            "epoch": ckpt.get("epoch"),
            "val_f1": ckpt.get("val_f1"),
            "class_names": class_names,
            "device": str(self.device),
        }
        return model, class_names, metadata

    def predict_pair(self, pre_image: Image.Image, post_image: Image.Image) -> Dict:
        """Classify a pre/post patch pair into damage_class, confidence, certainty, and probabilities."""
        pre_rgb = pre_image.convert("RGB")
        post_rgb = post_image.convert("RGB")

        pre_tensor = _PREPROCESS(pre_rgb).unsqueeze(0).to(self.device)
        post_tensor = _PREPROCESS(post_rgb).unsqueeze(0).to(self.device)

        with torch.no_grad():
            logits = self.model(pre_tensor, post_tensor)
            probs = torch.softmax(logits, dim=1)[0].detach().cpu().tolist()

        best_idx = max(range(len(probs)), key=lambda i: probs[i])
        damage_class = self.class_names[best_idx]
        confidence = round(float(probs[best_idx]), 4)
        certainty = confidence_to_certainty(confidence)
        class_probabilities = {
            name: round(float(prob), 4)
            for name, prob in zip(self.class_names, probs)
        }

        return {
            "damage_class": damage_class,
            "confidence": confidence,
            "certainty": certainty,
            "confidence_tier": "high" if confidence >= .75 else "medium" if confidence >= .45 else "low",
            "verification_status": "unverified",
            "assessment_source": "image_model",
            "class_probabilities": class_probabilities,
        }
