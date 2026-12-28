from PIL import Image, ImageDraw, ImageFilter
import numpy as np
S=1024
im=Image.new('RGBA',(S,S),(235,232,228,255))
d=ImageDraw.Draw(im)
for cx,cy in ((720,288),(300,720)):
    R=200
    # sclera, clean and bright with soft edge shading
    sc=Image.new('L',(S,S),0); ImageDraw.Draw(sc).ellipse((cx-R,cy-R,cx+R,cy+R),fill=255)
    ri=int(112*1.45/1.0*0.75)  # iris radius
    ri=196
    yy,xx=np.mgrid[0:S,0:S]; r=np.hypot(xx-cx,yy-cy)
    a=np.array(im).astype(float)
    # iris: radial gradient, dark rim to warm brown to amber near pupil
    t=np.clip(r/ri,0,1)
    col=np.stack([70-45*t**3+30*(1-t), 42-28*t**3+16*(1-t), 24-16*t**3+6*(1-t)],-1)
    # streaks
    ang=np.arctan2(yy-cy,xx-cx); streak=0.12*np.sin(ang*48)*np.sin(ang*13+1)
    col=col*(1+streak[...,None])
    m=(r<ri)
    edge=np.clip((ri-r)/3,0,1)
    a[...,:3]=a[...,:3]*(1-edge[...,None])+col*edge[...,None]
    # limbal ring
    ring=np.exp(-((r-ri+4)/5)**2)
    a[...,:3]*= (1-0.6*ring[...,None])
    # pupil
    pr=70; pe=np.clip((pr-r)/2.5,0,1)
    a[...,:3]=a[...,:3]*(1-pe[...,None])+np.array([12,8,6])*pe[...,None]
    im=Image.fromarray(a.clip(0,255).astype(np.uint8))
import os; os.makedirs('textures', exist_ok=True); im.save('textures/brown_eye_toon.png')
