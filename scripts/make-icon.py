from PIL import Image, ImageDraw, ImageFont

SIZE = 256
SCALE = 4
W = SIZE * SCALE

def lerp(a, b, t):
    return tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3))

img = Image.new('RGBA', (W, W), (0, 0, 0, 0))
draw = ImageDraw.Draw(img)

# Rounded square gradient background
top = (251, 114, 153)
bottom = (255, 166, 193)
gradient = Image.new('RGBA', (W, W), (0, 0, 0, 0))
gd = ImageDraw.Draw(gradient)
for y in range(W):
    t = y / (W - 1)
    gd.line([(0, y), (W, y)], fill=lerp(top, bottom, t) + (255,))

mask = Image.new('L', (W, W), 0)
md = ImageDraw.Draw(mask)
margin = 10 * SCALE
radius = 62 * SCALE
md.rounded_rectangle([margin, margin, W - margin, W - margin], radius=radius, fill=255)
img.paste(gradient, (0, 0), mask)

# Subtle inner highlight
highlight = Image.new('RGBA', (W, W), (0, 0, 0, 0))
hd = ImageDraw.Draw(highlight)
hd.rounded_rectangle([margin + 6 * SCALE, margin + 6 * SCALE, W - margin - 6 * SCALE, W - margin - 6 * SCALE], radius=radius - 6 * SCALE, outline=(255, 255, 255, 46), width=3 * SCALE)
img = Image.alpha_composite(img, highlight)

# White lowercase b
font_path = 'C:/Windows/Fonts/segoeuib.ttf'
font = ImageFont.truetype(font_path, 188 * SCALE)
draw = ImageDraw.Draw(img)
bbox = draw.textbbox((0, 0), 'b', font=font, anchor='ls')
text_w = bbox[2] - bbox[0]
text_h = bbox[3] - bbox[1]
x = (W - text_w) / 2 - bbox[0]
y = (W - text_h) / 2 - bbox[1] - 2 * SCALE
draw.text((x, y), 'b', font=font, fill=(255, 255, 255, 255), anchor='ls')

# Small play triangle accent in the lower-right
tri = [
    (W - 78 * SCALE, W - 78 * SCALE),
    (W - 78 * SCALE, W - 38 * SCALE),
    (W - 42 * SCALE, W - 58 * SCALE),
]
draw.polygon(tri, fill=(255, 255, 255, 235))

img = img.resize((SIZE, SIZE), Image.LANCZOS)
img.save('launcher/BiliSpaceClone.ico', format='ICO', sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
img.save('data/icon-preview.png')
print('icon written')
