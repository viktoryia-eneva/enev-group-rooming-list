# Image prompts – photoreal room tiles

The hotel view is assembled from photoreal room "tiles", one per room type, all with the same camera, light and frame so they stack into one building. Only **lit** rooms are generated: an empty room is the same tile darkened in the app, so both states always match.

Generate in landscape **3:2 (1536 × 1024)**. Paste the **style block** first, then the room block, as one prompt.

## Style block (same for every tile)

```
Photorealistic architectural 3D render, cut-away "dollhouse" view of ONE single hotel room seen
straight from the front, as if the front wall was removed. Camera: perfectly centred, front
elevation, eye level slightly above the floor, very slight top-down angle (about 8 degrees), 35mm,
no perspective tilt, the room box fills about 90% of the frame. The room is a clean rectangular box
with a visible cut edge of thick walls, floor slab and ceiling slab in matte deep navy blue
(#192d49), like one room sliced out of a modern boutique hotel. Background outside the box: solid
deep navy blue (#192d49), nothing else.

Mood: cozy late evening. Warm 2700K light from bedside lamps and a soft cove light, gentle glow,
soft realistic shadows, slight volumetric warmth. Materials: warm oak wood, cream and sand linen,
brushed brass details, a wool rug, one green plant. A large back window shows a night city with
softly blurred warm and teal lights (bokeh), a hint of blue hour sky.

Style references: high-end interior visualisation, Architectural Digest, V-Ray / Corona render,
ultra-detailed, crisp, premium. No people, no text, no logos, no watermark, no frames or borders
outside the room box.
```

## Test 1 – Double room (DBL)

```
Room content: one large double bed (king size) centred against the back wall, upholstered oak
headboard, crisp white sheets, a sand-coloured throw folded at the foot, four pillows. Two
matching oak bedside tables with brass lamps turned on. A small armchair in the corner with a
knitted blanket. Room proportions: width 1.6 × height.
```

## Test 2 – Twin room (TWIN)

```
Room content: two separate single beds side by side with a small oak bedside table and one brass
lamp between them, both lamps on, white sheets with sand-coloured throws, two pillows each.
A narrow oak desk with a chair by the window. Room proportions: width 1.6 × height.
```

The two test tiles were approved (saved as `tiles/dbl.webp` and `tiles/twin.webp`). Generate the rest **in the same chat** and add: `in exactly the same style, camera, frame, lighting and navy border as the previous images`.

## Single room (SGL) → `tiles/sgl.webp`

```
Room content: one single bed against the back wall, slightly off-centre to the left, oak
headboard, white sheets, sand-coloured throw, two pillows. One oak bedside table with a brass lamp
turned on. A small oak writing desk with a chair and a reading lamp on the right. A cozy armchair
with a knitted blanket. Room proportions: width 1.6 × height.
```

## Triple room (TPL) → `tiles/tpl.webp`

```
Room content: one double bed on the left and one single bed on the right, both against the back
wall with oak headboards, white sheets and sand-coloured throws. Oak bedside tables with brass
lamps turned on between and beside the beds. A small round coffee table with a vase of flowers.
Room proportions: width 1.6 × height.
```

## Lobby (ground floor) → `tiles/lobby.webp`, landscape 16:9

```
Same cut-away style, but a wide hotel LOBBY on the ground floor, seen straight from the front.
Warm oak reception desk on the right with a brass service bell and a small lamp, a big round
brass pendant light, a cream sofa and two armchairs on a wool rug on the left, tall green plants,
a glass entrance door in the back wall with warm light outside. Same deep navy cut edges and
navy background. Room proportions: width 3 × height. No people, no text, no logos.
```

## Night city backdrop → `tiles/city.webp`, landscape 16:9

```
Photorealistic wide night cityscape seen from a high floor, blue hour turning into night, deep
navy sky (#192d49 tones), distant skyscrapers with warm amber and teal window lights, soft bokeh,
light haze, a few neon signs far away, gentle reflections. The CENTRE of the image is calmer and
darker so a building can stand in front of it. Cinematic, premium, ultra-detailed. No people, no
text, no logos, no watermark.
```
