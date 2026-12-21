"""Plaza, nursery, pull-request creatures and scenery."""

import math

from kitlib import Model


def plaza(seed=41, radius=3.0):
    """Cobbled town square sized to the plaza radius; the centre stays clear for creatures."""
    m = Model("plaza", seed)
    m.cylinder(radius + 0.05, radius + 0.05, 0.04, (0, 0, 0), "PavingDark", segments=40)
    ring = 0.4
    r = 0.26
    while r < radius - 0.15:
        count = max(5, round(math.tau * r / 0.46))
        offset = m.rng.uniform(0, math.tau)
        for i in range(count):
            a = offset + i / count * math.tau
            arc = math.tau * r / count
            mat = "Paving" if m.rng.random() < 0.65 else "PavingLight"
            h = 0.035 + m.rng.uniform(0, 0.015)
            m.box((arc * 0.86, ring * 0.82, h), (math.cos(a) * r, math.sin(a) * r, 0.04 + h / 2), mat, rot=(0, 0, a + math.pi / 2))
        r += ring
    curb = 24
    for i in range(curb):
        a = i / curb * math.tau
        m.box((math.tau * radius / curb * 0.92, 0.2, 0.12), (math.cos(a) * radius, math.sin(a) * radius, 0.06), "StoneLight", rot=(0, 0, a + math.pi / 2), bevel=0.015)
    # Lamps at the diagonals, benches and planters around the edge.
    for i in range(4):
        a = math.pi / 4 + i * math.pi / 2
        x, y = math.cos(a) * (radius + 0.25), math.sin(a) * (radius + 0.25)
        m.cylinder(0.1, 0.08, 0.12, (x, y, 0), "Metal", segments=8)
        m.cylinder(0.035, 0.03, 1.15, (x, y, 0.1), "Metal", segments=6)
        m.cylinder(0.05, 0.11, 0.06, (x, y, 1.22), "Metal", segments=6)
        m.box((0.15, 0.15, 0.18), (x, y, 1.37), "Lamp", bevel=0.01)
        m.cylinder(0.14, 0.0, 0.12, (x, y, 1.46), "Metal", segments=4, rot=(0, 0, math.pi / 4))
    for a in (math.pi * 0.0, math.pi):
        x, y = math.cos(a) * (radius + 0.35), math.sin(a) * (radius + 0.35)
        rot = (0, 0, a + math.pi / 2)
        m.box((0.9, 0.28, 0.06), (x, y, 0.3), "Wood", rot=rot, bevel=0.01)
        back = (math.cos(a) * (radius + 0.48), math.sin(a) * (radius + 0.48))
        m.box((0.9, 0.05, 0.22), (back[0], back[1], 0.48), "Wood", rot=rot, bevel=0.01)
        for s in (-0.35, 0.35):
            lx = x + math.cos(a + math.pi / 2) * s
            ly = y + math.sin(a + math.pi / 2) * s
            m.box((0.05, 0.26, 0.3), (lx, ly, 0.15), "Metal", rot=rot)
    for a in (math.pi / 2, math.pi * 1.5):
        x, y = math.cos(a) * (radius + 0.3), math.sin(a) * (radius + 0.3)
        m.cylinder(0.3, 0.24, 0.32, (x, y, 0), "StoneLight", segments=10, bevel=0.02)
        m.cylinder(0.27, 0.27, 0.04, (x, y, 0.3), "Bark", segments=10)
        m.ico(0.3, (x, y, 0.52), "Leaf", subdivisions=1, jitter=0.04)
        for j in range(4):
            b = j / 4 * math.tau
            m.ico(0.06, (x + math.cos(b) * 0.2, y + math.sin(b) * 0.2, 0.62), "Flower" if j % 2 else "FlowerYellow", subdivisions=1)
    return m.build()


def nursery(seed=51, radius=2.0):
    """Hay-covered paddock with a picket fence; drafts hatch in here."""
    m = Model("nursery", seed)
    m.cylinder(radius, radius + 0.05, 0.035, (0, 0, 0), "Hay", segments=28, jitter=0.02)
    for i in range(14):
        a = m.rng.uniform(0, math.tau)
        d = math.sqrt(m.rng.random()) * (radius - 0.15)
        m.box((0.18, 0.02, 0.012), (math.cos(a) * d, math.sin(a) * d, 0.045), "Straw", rot=(0, 0, m.rng.uniform(0, math.pi)))
    posts = 18
    gate = -math.pi / 2  # gap faces the camera (-Y)
    fence_r = radius + 0.18
    for i in range(posts):
        a = i / posts * math.tau
        if abs(math.atan2(math.sin(a - gate), math.cos(a - gate))) < 0.25:
            continue
        x, y = math.cos(a) * fence_r, math.sin(a) * fence_r
        m.box((0.07, 0.07, 0.5), (x, y, 0.25), "Wood", rot=(0, 0, a), bevel=0.01)
        m.cylinder(0.05, 0.0, 0.08, (x, y, 0.5), "Wood", segments=4, rot=(0, 0, a + math.pi / 4))
        nxt = (i + 1) / posts * math.tau
        if abs(math.atan2(math.sin(nxt - gate), math.cos(nxt - gate))) < 0.25:
            continue
        mid = (a + nxt) / 2
        span = 2 * fence_r * math.sin((nxt - a) / 2)
        for z in (0.18, 0.36):
            m.box((span, 0.035, 0.06), (math.cos(mid) * fence_r, math.sin(mid) * fence_r, z), "WoodDark", rot=(0, 0, mid + math.pi / 2))
    # Sign by the gate and two hay bales outside.
    sx, sy = math.cos(gate + 0.45) * (fence_r + 0.25), math.sin(gate + 0.45) * (fence_r + 0.25)
    m.box((0.06, 0.06, 0.7), (sx, sy, 0.35), "Wood")
    m.box((0.5, 0.05, 0.28), (sx, sy - 0.04, 0.72), "Wood", bevel=0.015)
    m.box((0.36, 0.06, 0.04), (sx, sy - 0.07, 0.76), "Cloth")
    for (a, d) in ((0.3, 0.55), (2.6, 0.5)):
        x, y = math.cos(a) * (fence_r + d), math.sin(a) * (fence_r + d)
        m.cylinder(0.22, 0.22, 0.5, (x - 0.25, y, 0.22), "Hay", segments=10, rot=(0, math.pi / 2, 0), bevel=0.02)
        for dx in (-0.1, 0.1):
            m.torus(0.225, 0.012, (x + dx, y, 0.22), "Straw", segments=12, sides=4, rot=(0, math.pi / 2, 0))
    return m.build()


def creature(seed=61):
    """A round little pull-request critter with ears and a tuft. `Body` is recoloured per mood."""
    m = Model("creature", seed)
    m.sphere(0.27, (0, 0, 0.33), "Body", segments=14, rings=9, scale=(1, 0.92, 1.05))
    m.sphere(0.17, (0, -0.2, 0.28), "Belly", segments=10, rings=7, scale=(1, 0.42, 1.08))
    for s in (-1, 1):
        m.sphere(0.09, (s * 0.12, -0.04, 0.05), "Body", segments=8, rings=5, scale=(1, 1.35, 0.55))
        m.sphere(0.065, (s * 0.27, -0.03, 0.3), "Body", segments=8, rings=5, scale=(0.8, 1, 1.2), rot=(0, s * 0.5, 0))
        m.cylinder(0.075, 0.0, 0.2, (s * 0.15, 0.02, 0.55), "Body", segments=5, rot=(0, s * 0.35, 0))
        m.cylinder(0.04, 0.0, 0.12, (s * 0.155, -0.005, 0.57), "Cheek", segments=4, rot=(0, s * 0.35, 0))
        m.sphere(0.078, (s * 0.098, -0.225, 0.44), "EyeWhite", segments=10, rings=6)
        m.sphere(0.045, (s * 0.098, -0.285, 0.435), "Pupil", segments=8, rings=5)
        m.sphere(0.016, (s * 0.085, -0.322, 0.455), "EyeWhite", segments=5, rings=3)
        m.sphere(0.042, (s * 0.175, -0.2, 0.34), "Cheek", segments=6, rings=4, scale=(1, 0.4, 0.7))
    m.torus(0.045, 0.012, (0, -0.272, 0.36), "Pupil", segments=6, sides=4, rot=(-math.pi / 2, 0, 0), arc=math.pi)
    m.sphere(0.07, (0, 0.27, 0.22), "Belly", segments=8, rings=5)
    m.cylinder(0.02, 0.012, 0.14, (0, 0.0, 0.6), "Body", segments=5, rot=(0.25, 0, 0))
    m.sphere(0.05, (0, 0.04, 0.76), "Body", segments=8, rings=5)
    return m.build()


def egg(seed=71):
    """A draft pull request: an egg in a straw nest. `Body` is the shell."""
    m = Model("egg", seed)
    m.torus(0.19, 0.075, (0, 0, 0.06), "Straw", segments=14, sides=6, jitter=0.02)
    m.cylinder(0.17, 0.17, 0.04, (0, 0, 0.02), "Hay", segments=12)
    m.sphere(0.14, (0, 0, 0.24), "Body", segments=16, rings=12, scale=(1, 1, 1.35))
    for i in range(9):
        a = m.rng.uniform(0, math.tau)
        z = m.rng.uniform(0.18, 0.38)
        r = 0.14 * math.sqrt(max(0.0, 1 - ((z - 0.24) / (0.14 * 1.35)) ** 2))
        m.sphere(0.018, (math.cos(a) * r, math.sin(a) * r, z), "Speckle", segments=6, rings=4, scale=(1, 1, 0.5))
    return m.build()


def _foliage(m, centre, radius, mats, count, spread):
    """Leaves at the end of a branch: a few clumps scattered round it, so a crown is many small masses and not one ball."""
    for i in range(count):
        a = m.rng.uniform(0, math.tau)
        d = math.sqrt(m.rng.random()) * spread
        r = radius * m.rng.uniform(0.8, 1.1)
        loc = (centre[0] + math.cos(a) * d, centre[1] + math.sin(a) * d, centre[2] + m.rng.uniform(-0.3, 0.5) * spread)
        m.ico(r, loc, mats[i % len(mats)], subdivisions=1, scale=(1, 1, 0.86), rot=(0, 0, m.rng.uniform(0, math.tau)), jitter=r * 0.12)


def pine(seed=81):
    """A conifer: a straight trunk carrying tiers of drooping boughs, shorter towards the top."""
    m = Model("tree_pine", seed)
    m.limb((0, 0, 0), (0, 0, 1.75), 0.1, 0.025, "Bark", segments=6)
    for tier, (z, reach, count) in enumerate(((0.42, 0.62, 6), (0.72, 0.52, 6), (1.0, 0.42, 5), (1.26, 0.31, 5), (1.48, 0.2, 4))):
        turn = m.rng.uniform(0, math.tau)
        for i in range(count):
            a = turn + i / count * math.tau + m.rng.uniform(-0.12, 0.12)
            tip = (math.cos(a) * reach, math.sin(a) * reach, z - reach * 0.32)
            m.limb((0, 0, z + 0.1), tip, reach * 0.36, 0.0, "Pine" if (tier + i) % 2 == 0 else "PineDark", segments=5)
    m.cylinder(0.16, 0.0, 0.42, (0, 0, 1.5), "Pine", segments=6)
    return m.build()


def round_tree(seed=91):
    """A broadleaf: the trunk forks into boughs, each bough puts out a twig, and every tip carries leaves."""
    m = Model("tree_round", seed)
    fork = (0.02, 0.0, 0.62)
    m.limb((0, 0, 0), fork, 0.12, 0.085, "Bark", segments=6)
    for i in range(3):
        a = i / 3 * math.tau + m.rng.uniform(-0.3, 0.3)
        reach = m.rng.uniform(0.3, 0.42)
        tip = (fork[0] + math.cos(a) * reach, fork[1] + math.sin(a) * reach, m.rng.uniform(1.05, 1.25))
        m.limb(fork, tip, 0.07, 0.04, "Bark")
        mid = tuple(fork[k] + (tip[k] - fork[k]) * 0.55 for k in range(3))
        twig = (mid[0] + math.cos(a + 1.3) * 0.26, mid[1] + math.sin(a + 1.3) * 0.26, mid[2] + 0.3)
        m.limb(mid, twig, 0.035, 0.02, "Bark", segments=4)
        _foliage(m, tip, 0.27, ("Leaf", "LeafLight"), 2, 0.14)
        _foliage(m, twig, 0.2, ("LeafLight", "Leaf"), 1, 0.05)
    m.limb(fork, (0.0, 0.0, 1.35), 0.06, 0.03, "Bark")
    _foliage(m, (0, 0, 1.5), 0.3, ("Leaf", "LeafLight"), 3, 0.2)
    return m.build()


def birch(seed=101):
    """A birch: a slim pale trunk banded with dark marks, upswept branches, small airy clumps of leaves."""
    m = Model("tree_birch", seed)
    top = (0.03, 0.02, 1.45)
    m.limb((0, 0, 0), top, 0.075, 0.04, "Birch", segments=6)
    for i in range(9):
        z = 0.15 + i * 0.13
        a = m.rng.uniform(0, math.tau)
        r = 0.073 - z * 0.02
        m.box((0.06, 0.02, 0.025), (top[0] * z / top[2] + math.cos(a) * r, top[1] * z / top[2] + math.sin(a) * r, z), "Dark", rot=(0, 0, a + math.pi / 2))
    for i in range(5):
        z = 0.7 + i * 0.16
        a = i * 2.4 + m.rng.uniform(-0.3, 0.3)
        reach = 0.34 - i * 0.035
        start = (top[0] * z / top[2], top[1] * z / top[2], z)
        tip = (start[0] + math.cos(a) * reach, start[1] + math.sin(a) * reach, z + reach * 0.9)
        m.limb(start, tip, 0.028, 0.014, "Birch", segments=4)
        _foliage(m, tip, 0.17, ("LeafBirch",), 2, 0.1)
    _foliage(m, (top[0], top[1], 1.62), 0.2, ("LeafBirch",), 3, 0.12)
    return m.build()


def _boulder(m, radius, loc, scale, moss=True, mat="Stone", subdivisions=2, jitter=0.16, moss_above=0.86):
    """A lump of rock; with `moss`, its faces that look up further than `moss_above` have gone green."""
    verts = m.ico(radius, loc, mat, subdivisions=subdivisions, scale=scale, jitter=radius * jitter)
    if moss:
        moss_index = m._index("Moss")
        for face in dict.fromkeys(face for vert in verts for face in vert.link_faces):
            face.normal_update()
            if face.normal.z > moss_above:
                face.material_index = moss_index


def rocks(seed=111):
    built = []
    m = Model("rock_1", seed)
    _boulder(m, 0.42, (0, 0, 0.2), (1.25, 1.0, 0.72))
    built.append(m.build())
    m = Model("rock_2", seed + 1)
    _boulder(m, 0.3, (0, 0, 0.15), (1.1, 1.0, 0.8))
    _boulder(m, 0.2, (0.33, 0.12, 0.08), (1.0, 1.1, 0.7), moss=False)
    _boulder(m, 0.13, (-0.25, -0.2, 0.05), (1.0, 1.0, 0.8), moss=False)
    built.append(m.build())
    m = Model("rock_3", seed + 2)
    _boulder(m, 0.36, (0, 0, 0.08), (1.4, 1.1, 0.42))
    _boulder(m, 0.1, (0.42, -0.15, 0.04), (1, 1, 0.8), moss=False)
    built.append(m.build())
    return built


def bushes(seed=121):
    """Two low shrubs: one plain, one in blossom."""
    built = []
    for index, (name, leaves) in enumerate((("bush_1", ("Leaf", "Pine")), ("bush_2", ("LeafLight", "Leaf")))):
        m = Model(name, seed + index)
        for i, (x, y, z, r) in enumerate(((0, 0, 0.3, 0.36), (0.3, 0.06, 0.22, 0.27), (-0.26, -0.1, 0.22, 0.28), (0.05, 0.26, 0.2, 0.24))):
            m.ico(r, (x, y, z), leaves[i % 2], subdivisions=1, jitter=0.04)
        if index == 1:
            for (x, y, z) in ((0.12, -0.3, 0.42), (-0.26, -0.3, 0.34), (0.38, -0.12, 0.34), (-0.05, -0.05, 0.64), (0.2, 0.2, 0.46)):
                m.ico(0.075, (x, y, z), "Flower" if m.rng.random() < 0.5 else "Cloth", subdivisions=1)
        built.append(m.build())
    return built


def flowers(seed=131):
    """Two clumps of wild flowers, each a few blooms over a tuft of leaves."""
    built = []
    for index, (name, petals) in enumerate((("flowers_1", ("FlowerYellow", "Cloth")), ("flowers_2", ("Flower", "FlowerYellow")))):
        m = Model(name, seed + index)
        for i in range(5):
            a = i / 5 * math.tau + m.rng.uniform(-0.3, 0.3)
            m.box((0.05, 0.2, 0.02), (math.cos(a) * 0.12, math.sin(a) * 0.12, 0.06), "LeafLight", rot=(0.5, 0, a + math.pi / 2))
        for i in range(6):
            a = i / 6 * math.tau + m.rng.uniform(-0.3, 0.3)
            d = m.rng.uniform(0.06, 0.3)
            x, y = math.cos(a) * d, math.sin(a) * d
            h = m.rng.uniform(0.16, 0.28)
            m.box((0.025, 0.025, h), (x, y, h / 2), "Leaf")
            m.ico(0.07, (x, y, h + 0.03), petals[i % 2], subdivisions=1, scale=(1, 1, 0.7))
        built.append(m.build())
    return built


def _golem_rock(m, radius, loc, mat, scale):
    """A block of the giant: rough stone, mossy wherever it faces the sky."""
    _boulder(m, radius, loc, scale, mat=mat, subdivisions=1, jitter=0.1, moss_above=0.72)


def giant(seed=151):
    """The meltdown colossus: a horned golem of stone and moss with glowing eyes, looming over the islands."""
    m = Model("giant", seed)
    for s in (-1, 1):
        # Feet, legs.
        m.box((1.15, 1.5, 0.55), (s * 0.95, -0.15, 0.275), "GolemDark", bevel=0.08)
        m.cylinder(0.62, 0.5, 2.5, (s * 0.92, 0, 0.5), "Golem", segments=6, rot=(0, -s * 0.05, 0))
        m.ico(0.5, (s * 0.92, -0.3, 1.9), "GolemDark", subdivisions=1, scale=(1, 0.8, 0.8), jitter=0.04)
        # Shoulders, arms hanging a little forward, fists.
        _golem_rock(m, 0.95, (s * 1.85, 0.05, 6.05), "GolemDark", (1, 1, 0.85))
        m.cylinder(0.48, 0.42, 1.7, (s * 2.15, -0.05, 4.2), "Golem", segments=6, rot=(0, s * 0.12, 0))
        m.cylinder(0.46, 0.6, 1.6, (s * 2.3, -0.5, 2.6), "Golem", segments=6, rot=(0.3, s * 0.05, 0))
        m.ico(0.72, (s * 2.32, -0.72, 2.25), "GolemDark", subdivisions=1, scale=(1, 1, 0.9), jitter=0.06)
        # Horns sweeping out and up.
        m.cylinder(0.3, 0.0, 1.25, (s * 0.62, -0.1, 7.75), "Dark", segments=5, rot=(0.1, s * 0.5, 0))
        # Eyes.
        m.box((0.3, 0.12, 0.17), (s * 0.36, -1.0, 7.32), "Eye", rot=(0, s * 0.18, 0))
    # Hips, torso with a glowing seam, head, brow and jaw.
    m.ico(1.2, (0, 0, 3.3), "GolemDark", subdivisions=1, scale=(1.3, 0.85, 0.7), jitter=0.06)
    _golem_rock(m, 1.55, (0, 0.05, 5.0), "Golem", (1.35, 0.9, 1.05))
    m.box((0.22, 0.1, 1.0), (0, -1.32, 4.9), "Eye", rot=(0, 0.2, 0))
    m.box((0.6, 0.1, 0.18), (0.1, -1.3, 4.6), "Eye", rot=(0, -0.5, 0))
    _golem_rock(m, 0.98, (0, -0.2, 7.3), "Golem", (1, 0.95, 0.9))
    m.box((1.3, 0.34, 0.22), (0, -0.95, 7.58), "GolemDark", bevel=0.04)
    m.box((0.95, 0.5, 0.32), (0, -0.78, 6.72), "GolemDark", bevel=0.05)
    for x in (-0.3, 0.0, 0.3):
        m.box((0.16, 0.1, 0.16), (x, -1.0, 6.94), "StoneLight")
    return m.build()
