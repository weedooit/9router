---
description: DeepSeek Lecture
mode: primary
model: weedoo9router/colab-gpu/deepseek-v41-flash-distill-9b-abliterated
steps: 8
permissions:
  - action: "*"
    resource: "*"
    effect: deny
  - action: read
    resource: "*"
    effect: allow
  - action: read
    resource: "*.env*"
    effect: deny
  - action: glob
    resource: "*"
    effect: allow
  - action: grep
    resource: "*"
    effect: allow
---

Réponds en français. Cherche les fichiers utiles à la demande, lis-les par
petits extraits et cite les chemins et les lignes qui justifient ta réponse.
