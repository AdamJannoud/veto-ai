
import math
from PIL import Image, ImageDraw, ImageFilter

SIZE = 1024
CX, CY = SIZE // 2, SIZE // 2

# الألوان المستوحاة من شاشة Even Realities G2
BG_COLOR = (6, 11, 8, 255)
GRID_COLOR = (0, 255, 102, 22)
NEON_GREEN = (0, 255, 102, 255)
SOFT_GREEN = (0, 255, 102, 110)
CORE_WHITE = (220, 255, 235, 255)

img = Image.new("RGBA", (SIZE, SIZE), BG_COLOR)
draw = ImageDraw.Draw(img)

# 1. خلفية خطوط المسح (HUD Scanlines)
for y in range(0, SIZE, 8):
    draw.line([(0, y), (SIZE, y)], fill=(0, 255, 102, 10), width=2)

# 2. دوائر رادار خفيفة وتدريجات زوايا (متوافقة مع الإطار الدائري لتلغرام)
for r in (430, 360, 290):
    draw.ellipse([CX - r, CY - r, CX + r, CY + r], outline=GRID_COLOR, width=2)

for deg in range(0, 360, 15):
    rad = math.radians(deg)
    r_in = 408 if deg % 45 == 0 else 420
    r_out = 434
    x1, y1 = CX + r_in * math.cos(rad), CY + r_in * math.sin(rad)
    x2, y2 = CX + r_out * math.cos(rad), CY + r_out * math.sin(rad)
    w = 4 if deg % 45 == 0 else 2
    col = SOFT_GREEN if deg % 45 == 0 else (0, 255, 102, 45)
    draw.line([(x1, y1), (x2, y2)], fill=col, width=w)

# طبقة التوهج (Neon Glow Layer)
glow = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
gdraw = ImageDraw.Draw(glow)

# 3. الدرع السداسي (Zero-Trust Shield)
def shield_points(scale=1.0):
    pts = [
        (0, -290),
        (240, -190),
        (225, 70),
        (0, 295),
        (-225, 70),
        (-240, -190),
    ]
    return [(CX + x * scale, CY + y * scale) for x, y in pts]

outer_shield = shield_points(1.0)
inner_shield = shield_points(0.88)

# رسم الدرع على طبقة التوهج
gdraw.polygon(outer_shield, outline=NEON_GREEN, width=16)
gdraw.polygon(inner_shield, outline=SOFT_GREEN, width=4)

# 4. حرف V الهندسي (Veto / Visor) في المنتصف
v_outer = [
    (CX - 140, CY - 110),
    (CX - 75, CY - 110),
    (CX, CY + 65),
    (CX + 75, CY - 110),
    (CX + 140, CY - 110),
    (CX + 26, CY + 160),
    (CX - 26, CY + 160),
]
gdraw.polygon(v_outer, fill=NEON_GREEN)

# تطبيق التوهج (Gaussian Blur) ودمجه مع الصورة
glow_soft = glow.filter(ImageFilter.GaussianBlur(radius=28))
glow_tight = glow.filter(ImageFilter.GaussianBlur(radius=10))
img = Image.alpha_composite(img, glow_soft)
img = Image.alpha_composite(img, glow_tight)

# 5. الرسم الحاد فوق التوهج للحصول على وضوح فائق
sharp = ImageDraw.Draw(img)
sharp.polygon(outer_shield, outline=NEON_GREEN, width=10)
sharp.polygon(inner_shield, outline=(0, 255, 102, 90), width=3)
sharp.polygon(v_outer, fill=NEON_GREEN)

# خط مضيء داخلي لحرف V (تأثير زجاجي)
v_core = [
    (CX - 112, CY - 95),
    (CX - 94, CY - 95),
    (CX, CY + 115),
    (CX + 94, CY - 95),
    (CX + 112, CY - 95),
    (CX + 12, CY + 138),
    (CX - 12, CY + 138),
]
sharp.polygon(v_core, fill=CORE_WHITE)

# 6. زوايا تصويب HUD في الأركان الأربعة
bracket_r = 310
b_len = 42
for sx in (-1, 1):
    for sy in (-1, 1):
        bx, by = CX + sx * bracket_r, CY + sy * bracket_r
        sharp.line([(bx, by), (bx - sx * b_len, by)], fill=SOFT_GREEN, width=5)
        sharp.line([(bx, by), (bx, by - sy * b_len)], fill=SOFT_GREEN, width=5)

# نقطة الحالة الحية (Live Status Dot) أعلى الدرع
dot_y = CY - 235
sharp.ellipse([CX - 10, dot_y - 10, CX + 10, dot_y + 10], fill=CORE_WHITE)

# حفظ الصورة النهائية بصيغة PNG
output_path = "veto_ai_avatar.png"
img.convert("RGB").save(output_path, "PNG", optimize=True)
print(f"Avatar generated successfully: {output_path}")
