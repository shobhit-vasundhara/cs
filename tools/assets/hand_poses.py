"""Palm placement for fit_hands.py. `along`: wrist to knuckles. `palm`: where the palm faces. `knuckle`: middle knuckle joint.
`thumb`: directions of its three bones. `fingers`: exceptions to closing until contact (`fix` = joint angles in degrees)."""
# Rotation and offset the game gives a model (WEAPON_META in weapon-models.ts; `view` where it has one).
WEAPONS = {'knife': ((62, 0, 0), (0, 0, 0)), 'he': ((0, 0, 0), (0, .6, -.4)), 'flash': ((0, 0, 0), (0, .6, -.4)), 'smoke': ((-54.7, 150, 54.7), (0, .5, -.4)), 'c4': ((-90, -62, 90), (0, 0, 0))}

# Two-handed thumbs-forward grip: web of the hand high on the backstrap, trigger finger flat along the frame,
# support palm on the open left panel, its fingers over the firing hand's fingers right under the trigger guard, both thumbs forward.
PISTOL_R = dict(along=(.12, -.14, -1), palm=(-1, 0, -.2), knuckle=(1.08, -.5, -.35), thumb=((-.75, .2, -.7), (-.35, 0, -1), (.05, -.03, -1)),
                fingers={'point': dict(fix=(8, 50, 34), spread=-3)})
PISTOL_L = dict(along=(.5, -.38, -.9), palm=(1, 0, .45), knuckle=(-1.35, -1.1, -1.45), thumb=((.2, .45, -.9), (.3, .1, -1), (.16, 0, -1)))
# Rifle pistol grips are raked further back, so the firing hand points a little more down.
RIFLE_R = dict(along=(-.1, -.2, -1), palm=(-1, 0, -.12), knuckle=(.82, -.6, -.35), thumb=((-.8, .1, -.6), (-.45, -.25, -.9), (.15, -.45, -.9)),
               fingers={'point': dict(fix=(8, 46, 30), spread=-3)})
# Handguard lies in the palm: thumb along the left side, fingers up the right side. Measured from the hold point.
GUARD_L = dict(along=(.62, .05, -.8), palm=(-.15, 1, .05), knuckle=(.45, -1.0, -.2), thumb=((-.35, .7, -.65), (.12, .75, -.7), (.25, .4, -.9)))
# Magazine in the fist, measured from the magazine.
MAG_L = dict(along=(.25, .1, -1), palm=(1, 0, .1), knuckle=(-.95, .2, -.9), thumb=((.1, .6, -.6), (.3, .5, -.8), (.5, .2, -.8)), elbow=(-.6, -.75, .8))
PMAG_L = dict(along=(.15, .45, -1), palm=(1, .1, .1), knuckle=(-.95, .1, -.5), thumb=((.1, .7, -.5), (.35, .6, -.6), (.5, .4, -.6)), elbow=(-.5, -.8, .8))
# Overhand pull on a slide or charging handle.
RACK_L = dict(along=(1, .02, -.3), palm=(0, -1, .05), knuckle=(.1, .95, -.1), thumb=((.3, -.45, .7), (.6, -.6, .3), (.6, -.7, 0)), elbow=(-1, -.55, .45))
BOLT_R = dict(along=(-.35, -.05, -.95), palm=(-.65, -.75, 0), knuckle=(.95, .75, .75), thumb=((-.75, -.4, -.5), (-.5, -.6, -.6), (-.1, -.7, -.7)),
              fingers={'point': dict(fix=(30, 62, 35)), 'middle': dict(fix=(36, 70, 40)), 'ring': dict(fix=(44, 78, 45)), 'pink': dict(fix=(50, 82, 45))})
KNIFE_R = dict(along=(-.15, -.47, -.88), palm=(-1, 0, 0), knuckle=(.85, -.2, -.2), thumb=((-.8, .3, -.5), (-.75, .1, -.7), (-.3, -.3, -.9)))
BALL_R = dict(along=(-.15, .1, -1), palm=(-1, .1, -.1), knuckle=(1.5, .2, -.95), thumb=((-.6, .6, -.4), (-.8, .35, -.4), (-.85, .1, -.5)))
PIN_L = dict(along=(.8, .1, -.6), palm=(.2, -1, .1), knuckle=(-1.2, .5, .6), thumb=((.6, -.3, -.3), (.9, -.1, -.4), (1, .1, -.3)),
             fingers={'point': dict(fix=(30, 60, 30)), 'middle': dict(fix=(55, 80, 45)), 'ring': dict(fix=(65, 90, 50)), 'pink': dict(fix=(65, 90, 50))}, elbow=(-1, -.6, .5))

def at(p, a): return {**p, 'knuckle': tuple(x + y for x, y in zip(p['knuckle'], a))}
# Same anchors as WEAPON_META.
HOLD = {'ak47': (0, 1.6, -11.8), 'm4a1': (0, 2.6, -10.6), 'awp': (0, 1.4, -13.4), 'mp5': (0, 3.2, -9.8)}
MAG = {'ak47': (0, -2.4, -6.8), 'm4a1': (0, -1.4, -5.4), 'awp': (0, -1.8, -6.2), 'mp5': (0, -1.6, -7.8), 'glock': (0, -3, .6), 'usp': (0, -3, .6), 'deagle': (0, -3, .6)}
RACK = {'ak47': (1.5, 3.3, -5.4), 'm4a1': (0, 4.3, .2), 'mp5': (-1, 5.4, -9), 'glock': (0, 2.6, .6), 'usp': (0, 2.4, .6), 'deagle': (0, 2.8, .6)}
POSES = {}
for w in ('glock', 'usp', 'deagle'):
    POSES[w] = dict(weapon=w, R=PISTOL_R, L=PISTOL_L)
for w, h in HOLD.items():
    POSES[w] = dict(weapon=w, R=RIFLE_R, L=at(GUARD_L, h), focus=(0, 1, -6), dist=26, eye=(-5.6, 7.6, 18))
for w, m in MAG.items():
    p = len(w) > 4 or w == 'usp'
    POSES[w + ':mag'] = dict(weapon=w, hide=('body', 'bolt'), L=at(PMAG_L if w in ('glock', 'usp', 'deagle') else MAG_L, m), focus=m, dist=14)
for w, k in RACK.items():
    POSES[w + ':rack'] = dict(weapon=w, L=at(RACK_L, k), focus=k, dist=15)
POSES['awp:bolt'] = dict(weapon='awp', R=at(BOLT_R, (2.4, 2.2, -2.4)), focus=(2, 2, -2), dist=15)
POSES['knife'] = dict(weapon='knife', R=KNIFE_R)
for w in ('he', 'flash', 'smoke'):
    POSES[w] = dict(weapon=w, R=BALL_R); POSES[w + ':pin'] = dict(weapon=w, L=at(PIN_L, (-.6, 2.6, 0)), focus=(0, 1.5, 0))
# The bomb is carried by its ends, keypad towards the player.
C4_R = dict(along=(-.3, .2, -1), palm=(-.35, 1, .2), knuckle=(3.6, -2.35, -.7), thumb=((.1, .9, -.2), (-.45, .8, -.3), (-.6, .6, -.5)), elbow=(.5, -.5, 1))
C4_L = dict(along=(.3, .2, -1), palm=(.35, 1, .2), knuckle=(-3.6, -2.35, -.7), thumb=((-.1, .9, -.2), (.45, .8, -.3), (.6, .6, -.5)), elbow=(-.5, -.5, 1))
POSES['c4'] = dict(weapon='c4', R=C4_R, L=C4_L, focus=(0, 0, 0), dist=20, eye=(0, 7.5, 16))
# Planting: left index finger types on the keypad.
POSES['c4:tap'] = dict(weapon='c4', focus=(0, 0, 0), dist=20, eye=(0, 7.5, 16), L=dict(along=(.5, -.45, -.75), palm=(.05, -.85, .5), knuckle=(-1.9, 3.3, 3.2), thumb=((.6, -.5, -.3), (.6, -.6, -.5), (.3, -.7, -.6)), elbow=(-.6, -.3, 1),
    fingers={'point': dict(fix=(12, 14, 8)), 'middle': dict(fix=(55, 80, 45)), 'ring': dict(fix=(62, 88, 50)), 'pink': dict(fix=(65, 90, 50))}))
