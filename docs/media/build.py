"""Draw Baton's README images: Dash the relay baton, on a running track.

    pip install playwright pillow      # it uses the Chrome you already have
    python3 docs/media/build.py

Everything is drawn here as SVG. The fonts come from Google Fonts.
"""
import io,math,random
from pathlib import Path
from PIL import Image
from playwright.sync_api import sync_playwright

FONTS='<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Anton&family=Barlow+Condensed:wght@600;700&family=JetBrains+Mono:wght@700&display=block">'
INK,GOLD,CREAM,RED,GREEN='#2A120D','#FFC021','#FFF6E8','#E23B25','#3F8F3A'
GLOVE,SHADE='#FFFDF8','#E9DCC8'
DISPLAY,TEXT,MONO='Anton','Barlow Condensed','JetBrains Mono'

def colours(dark):
    return dict(red='#7A1F17',lane='#6B1812',line='#F3D9C4',grass='#24361F',ink='#FFF1E0') if dark else dict(red='#D2452D',lane='#C63D26',line='#FFF4E6',grass='#5E8C3A',ink='#FFF9F0')

# Drawing helpers
def t(x,y,s,size,fill,font,extra=''):return f'<text x="{x}" y="{y}" font-size="{size}" fill="{fill}" font-family="{font}" {extra}>{s}</text>'
def p(d,fill='none',st=INK,w=9,x=''):return f'<path d="{d}" fill="{fill}" stroke="{st}" stroke-width="{w}" stroke-linecap="round" stroke-linejoin="round" {x}/>'
def g(x,y,s,rot=0,sc=1,flip=1):return f'<g transform="translate({x} {y}) rotate({rot}) scale({sc*flip} {sc})">{s}</g>'
def taper(pts,w):
    "a limb with changing width along a smooth curve through pts; returns polygon points"
    n=len(pts);P=[pts[0]]+list(pts)+[pts[-1]];out=[];wid=[]
    for i in range(n-1):
        a,b,c,d=P[i:i+4]
        for k in range(12):
            u=k/12;f=lambda q:.5*((2*b[q])+(-a[q]+c[q])*u+(2*a[q]-5*b[q]+4*c[q]-d[q])*u*u+(-a[q]+3*b[q]-3*c[q]+d[q])*u**3)
            out.append((f(0),f(1)));e=u*u*(3-2*u);wid.append(w[i]+(w[i+1]-w[i])*e)
    out.append(pts[-1]);wid.append(w[-1]);L=[];Rr=[]
    for i,(x,y) in enumerate(out):
        x0,y0=out[max(0,i-1)];x1,y1=out[min(len(out)-1,i+1)];h=math.hypot(x1-x0,y1-y0) or 1;nx,ny=-(y1-y0)/h,(x1-x0)/h;q=wid[i]/2
        L.append((x+nx*q,y+ny*q));Rr.append((x-nx*q,y-ny*q))
    (x,y),q=out[-1],wid[-1]/2;a=math.atan2(L[-1][1]-y,L[-1][0]-x);tip=[(x+q*math.cos(a-math.pi*k/12),y+q*math.sin(a-math.pi*k/12)) for k in range(1,12)]
    return 'M'+'L'.join(f'{a:.1f} {b:.1f}' for a,b in L+tip+Rr[::-1])+'Z'
def solid(shapes,c,o=9):
    "one outline around everything, so parts read as one hand"
    return ''.join(f'<path d="{d}" fill="{INK}" stroke="{INK}" stroke-width="{o*2}" stroke-linejoin="round"/>' for d in shapes)+''.join(f'<path d="{d}" fill="{c}" stroke="{c}" stroke-width="1"/>' for d in shapes)
def pill(a,b,d,w,w2=None):
    "a chunky cartoon finger, round at both ends"
    x,y=a;q=w/2;return [f'M{x-q} {y}a{q} {q} 0 1 0 {w} 0a{q} {q} 0 1 0 {-w} 0Z',taper([a,b,d],[w,w,w2 or w])]
def roll(x,y,rot,w):
    "the rolled cuff of a glove"
    return g(x,y,f'<rect x="-21" y="{-w/2}" width="42" height="{w}" rx="21" fill="{GLOVE}" stroke="{INK}" stroke-width="9"/><path d="M8 {-w/2+20}V{w/2-20}" stroke="{SHADE}" stroke-width="8" stroke-linecap="round"/>',rot)

# Dash
def glove(x,y,rot,flip=1):
    "Dash's own closed hand"
    b=f'<path d="M-27 -20Q-26 -32 -12 -32H14Q30 -31 30 -14V12Q29 30 12 30H-10Q-28 30 -28 12Z" fill="{CREAM}" stroke="{INK}" stroke-width="8"/>'
    b+=p('M2 -14H28M2 1H29M4 15H27',w=5)+f'<path d="M-24 -10Q-22 -26 -6 -24L8 -21Q16 -17 10 -9Q2 -5 -8 -8" fill="{CREAM}" stroke="{INK}" stroke-width="6" stroke-linejoin="round"/>'
    return g(x,y,b,rot,1,flip)
def arm(pts,w):return solid([taper(pts,w)],GOLD,8)
def dash(mood='wink',bib=True,tail=0,arms='',front='',legs=''):
    "Body centred on 0,0: 184 wide, 330 tall."
    o=arms+legs
    # a hollow relay tube: open top, curved bands, tape at the foot
    band=lambda y,h:f'M-80 {y}A80 20 0 0 0 80 {y}V{y+h}A80 20 0 0 1 -80 {y+h}Z'
    body='M-80 -168V%dA80 20 0 0 0 80 %dV-168A80 20 0 0 0 -80 -168Z'%(172+tail,172+tail)
    o+=f'<path d="{body}" fill="{GOLD}"/><path d="M46 -154Q80 -160 80 -168V{172+tail}Q76 {184+tail} 46 {189+tail}Z" fill="#F09A00" opacity=".65"/><path d="M-62 -96V{150+tail}" stroke="#FFE08A" stroke-width="11" stroke-linecap="round"/>'
    o+=p(band(126+tail,34),RED,w=7)+p(band(-140,34),CREAM,w=7)+p('M-78 -122A80 20 0 0 0 78 -122',st=RED,w=9)
    if bib:o+=f'<g transform="translate(0 4) rotate(-3)"><rect x="-54" y="38" width="108" height="60" rx="7" fill="{CREAM}" stroke="{INK}" stroke-width="7"/>'+t(0,84,'404',44,INK,'Anton','text-anchor="middle" letter-spacing="2"')+'</g>'
    o+=p(body,w=10)+f'<ellipse cx="0" cy="-168" rx="80" ry="20" fill="#FFD766" stroke="{INK}" stroke-width="10"/><ellipse cx="0" cy="-167" rx="54" ry="10" fill="{INK}"/><g transform="translate(-2 8) scale(.94)">'
    if mood=='wink':
        o+=f'<ellipse cx="-34" cy="-48" rx="23" ry="27" fill="#fff" stroke="{INK}" stroke-width="7"/><circle cx="-26" cy="-45" r="12" fill="{INK}"/><circle cx="-22" cy="-50" r="4" fill="#fff"/>'+p('M-62 -80Q-38 -100 -12 -84',w=9)+p('M22 -44Q42 -64 62 -42',w=9)
        o+=p('M-30 -8Q8 20 50 -14',w=8)+p('M8 5C6 26 34 28 34 1Z','#F2587A',w=6)+p('M50 -22l8 10',w=7)
    if mood=='side':
        for x in(-32,34):o+=f'<ellipse cx="{x}" cy="-48" rx="24" ry="25" fill="#fff" stroke="{INK}" stroke-width="7"/><circle cx="{x+11}" cy="-42" r="11" fill="{INK}"/><path d="M{x-25} -52Q{x} -62 {x+25} -52V-76H{x-25}Z" fill="{GOLD}"/>'+p(f'M{x-25} -52H{x+25}',w=8)
        o+=p('M6 -88L58 -98',w=9)+p('M-58 -80L-10 -78',w=9)+p('M-18 0Q14 14 46 -10',w=8)+p('M46 -20q8 6 4 16',w=6)
    return o+'</g>'+front
def flag(x,y,rot,word='STALE'):return g(x,y,p('M0 60V-150',st=INK,w=16)+p('M0 60V-150',st='#C98B4A',w=5)+p('M-4 -150C-44 -172 -84 -128 -146 -150V-66C-84 -44 -44 -88 -4 -66Z',CREAM,w=8)+t(-75,-92,word,42,RED,'Anton','text-anchor="middle" transform="rotate(-3 -75 -92)"'),rot,.76)

# The scene
def sheet(x,y,rot):
    "the handoff, with each claim checked"
    M,B=MONO,TEXT;o='<path d="M-182 -200H128L182 -146V200H-182Z" fill="#000" opacity=".22" transform="translate(10 14)"/>'
    o+=p('M-182 -200H128L182 -146V200H-182Z','#FFFDF8',w=9)+p('M128 -200V-146H182',SHADE,w=8)
    o+=t(-112,-146,'HANDOFF.md',36,INK,M,'font-weight="700"')+p('M-154 -122H100',st=SHADE,w=6)
    def row(y,claim,ok,why,w):
        r=f'<circle cx="-132" cy="{y-10}" r="22" fill="{"#3F8F3A" if ok else RED}"/>'+p(f'M-142 {y-10}l8 9l14 -18' if ok else f'M-140 {y-18}l16 16M-124 {y-18}l-16 16',st='#fff',w=7)+t(-98,y,claim,28,INK,M,'font-weight="700"')
        if not ok:r+=p(f'M-102 {y-7}Q{-102+w/2} {y-15} {w-98} {y-10}',st=RED,w=6)
        return r+t(-98,y+36,why,32,'#3F8F3A' if ok else RED,B,'font-weight="700"')
    o+=row(-66,'feat/checkout',0,'merged, then deleted',222)+row(38,'npm run lint',0,'no such script',206)+row(142,'npm test',1,'still there',0)
    return g(x,y,o,rot)
def handover():
    "Dash between two runners, holding up a handoff that he has checked."
    o='';X,Y,RO,SC=1122,272,8,1.14
    A1,A2='#3F7FD9','#8CC7E8'
    back=solid([taper([(-236,560),(-176,420),(-126,344)],[76,73,70])],A1)+p('M-196 408Q-186 384 -170 366',st='#7FB0F2',w=9)+solid(['M-86 226Q-86 206 -60 202L40 200V322L-58 322Z'],GLOVE)
    F=[((86,228),(20,227),(-34,231),46),((88,269),(20,270),(-40,273),47),((82,309),(20,311),(-28,313),44)]
    front=''.join(solid(pill(a,b,d,w,w-3),GLOVE,8)+p(f'M{a[0]+4} {a[1]-7}q7 7 1 15',st=SHADE,w=6) for a,b,d,w in F[::-1])
    front+=solid(['M-122 278Q-126 176 -34 172L18 172A21 21 0 0 1 18 214L-14 216Q-46 220 -58 250Q-64 266 -84 272V322Q-118 318 -122 278Z'],GLOVE,8)+p('M-100 258Q-96 222 -70 206',st=SHADE,w=7)+roll(-128,326,-50,92)
    ar=arm([(-66,-8),(-108,-6),(-126,-40),(-120,-76)],[32,32,30,28])+flag(-119,-88,-6)+glove(-119,-84,-6,-1)
    ar+=arm([(64,-4),(92,4),(112,16),(120,34)],[32,32,30,28])
    o+=sheet(1396,520,4)
    o+=g(X,Y,back,RO,SC)+g(X,Y,dash('wink',tail=170,arms=ar,front=''),RO,SC)+g(X,Y,front,RO,SC)
    o+=glove(1262,322,-40,-1)
    h=solid([taper([(300,-60),(210,-34),(118,-8)],[84,82,80])],A2)
    H=['M112 -50Q62 -78 14 -64Q-22 -52 -22 -4Q-22 46 18 58Q70 68 112 44Z']+pill((6,-34),(-46,-56),(-96,-56),50,46)+pill((-2,6),(-60,0),(-112,8),51,47)+pill((14,42),(-34,54),(-80,72),47,43)+pill((66,-44),(40,-92),(6,-122),54,48)
    h+=solid(H,GLOVE)+p('M-18 -20L-50 -28M-14 26L-46 30',w=8)+p('M64 -40Q34 -14 46 32',st=SHADE,w=9)+roll(122,-8,-14,120)
    return o+g(1470,150,h,2,.74)

def track(c,w,h,top,lane,bend):
    "Lanes seen from above. They run straight, then turn up at x=bend."
    cy=-60;R=[top-cy+lane*i for i in range(12)];d=lambda r:f'M-20 {cy+r}H{bend}A{r} {r} 0 0 0 {bend+r} {cy}V-20'
    o=f'<rect width="{w}" height="{h}" fill="{c["red"]}"/><path d="{d(R[0])}H-20Z" fill="{c["grass"]}"/>'
    o+=''.join(f'<path d="{d(r+lane/2)}" fill="none" stroke="{c["lane"]}" stroke-width="{lane}"/>' for r in R[::2])
    o+=''.join(f'<path d="{d(r)}" fill="none" stroke="{c["line"]}" stroke-width="6"/>' for r in R)
    q=random.Random(3);return o+''.join(f'<circle cx="{q.uniform(0,w):.0f}" cy="{q.uniform(top,h):.0f}" r="{q.uniform(.8,1.9):.1f}" fill="{"#000" if q.random()<.6 else "#fff"}" opacity=".16"/>' for _ in range(w*h//760))

def title(c,x,y):return t(x,y,'Baton',62,c['ink'],DISPLAY,'letter-spacing="1"')+t(x+178,y-2,'by bstack',30,c['ink'],TEXT,'font-weight="600" opacity=".85"')
SUB='Checks your agent’s notes against git and GitHub.'

def hero(c,phone):
    if not phone:
        o=track(c,1600,760,136,132,1010)+title(c,84,92)
        o+=t(84,250,'CATCH THE HANDOFF',112,c['ink'],DISPLAY,'letter-spacing="1.5"')+t(84,382,'THAT WENT STALE.',112,GOLD,DISPLAY,'letter-spacing="1.5"')
        return 1600,760,o+t(84,478,SUB,42,c['ink'],TEXT,'font-weight="600"')+handover()
    o=track(c,800,1180,112,114,760)+title(c,48,82)
    o+=t(48,211,'CATCH THE HANDOFF',94,c['ink'],DISPLAY,'letter-spacing="1"')+t(48,325,'THAT WENT STALE.',94,GOLD,DISPLAY,'letter-spacing="1"')
    return 800,1180,o+t(48,410,SUB,40,c['ink'],TEXT,'font-weight="600"')+f'<g transform="translate(-832 420)">{handover()}</g>'

def social(c):
    "The card that shows when someone shares a link to the repo. GitHub asks for 1280 by 640."
    o=track(c,1600,800,176,132,1010)+title(c,84,118)
    o+=t(84,290,'CATCH THE HANDOFF',112,c['ink'],DISPLAY,'letter-spacing="1.5"')+t(84,422,'THAT WENT STALE.',112,GOLD,DISPLAY,'letter-spacing="1.5"')
    return 1600,800,o+t(84,522,SUB,46,c['ink'],TEXT,'font-weight="600"')+f'<g transform="translate(0 40)">{handover()}</g>'

# The four claims in the README's terminal example, which is a real run.
CLAIMS=(('Work is on branch','feat/checkout','It was merged and deleted'),('The working tree is','clean','src/cart.js changed'),
        ('Move the rates out of','src/old-tax.js','That file was removed'),('Before you commit, run','npm run lint','There is no lint script'))
def chip(x,y,s,size):
    w=len(s)*size*.6+30;return f'<rect x="{x}" y="{y-size*1.05:.0f}" width="{w:.0f}" height="{size*1.5:.0f}" rx="9" fill="{CREAM}"/>'+t(x+15,y,s,size,INK,MONO,'font-weight="700"')
def cross(x,y):return f'<circle cx="{x}" cy="{y}" r="27" fill="{CREAM}"/>'+p(f'M{x-10} {y-10}l20 20M{x+10} {y-10}l-20 20',st=RED,w=9)
def finish(x,y,h,n=3,s=22):
    return ''.join(f'<rect x="{x+i*s}" y="{y+j*s}" width="{s}" height="{min(s,h-j*s)}" fill="{INK if (i+j)%2 else "#fff"}"/>' for i in range(n) for j in range(math.ceil(h/s)))

def checked(c,phone):
    if not phone:
        w,h,top,lane=1600,620,104,129;o=track(c,w,h,top,lane,1610)
        o+=t(84,68,'What the handoff says',42,c['ink'],TEXT,'font-weight="700"')+t(1010,68,'What git says',42,c['ink'],TEXT,'font-weight="700"')+finish(880,top,h-top)
        for i,(a,b,v) in enumerate(CLAIMS):
            y=top+lane*i+lane/2+14
            o+=t(84,y+8,i+1,64,c['line'],DISPLAY,'opacity=".9"')+t(150,y,a,40,c['ink'],TEXT,'font-weight="600"')+chip(520,y,b,31)+cross(1010+16,y-13)+t(1074,y+1,v,44,c['ink'],TEXT,'font-weight="700"')
        return w,h,o
    w,h,top,lane=800,1010,100,227;o=track(c,w,h,top,lane,810)+t(48,68,'What the handoff says, and what git says',42,c['ink'],TEXT,'font-weight="700"')
    for i,(a,b,v) in enumerate(CLAIMS):
        y=top+lane*i;o+=t(48,y+146,i+1,96,c['line'],DISPLAY,'opacity=".9"')+t(126,y+66,a,42,c['ink'],TEXT,'font-weight="600"')+chip(126,y+124,b,34)+cross(153,y+178)+t(196,y+193,v,46,GOLD,TEXT,'font-weight="700"')
    return w,h,o

def render(page,w,h,body,radius):
    page.set_viewport_size({'width':w,'height':h})
    page.set_content(f'<!doctype html>{FONTS}<style>*{{margin:0}}svg{{display:block;border-radius:{radius}px}}</style><svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}">{body}</svg>',wait_until='networkidle')
    if not page.evaluate("Promise.all(['Anton','Barlow Condensed','JetBrains Mono'].map(f=>document.fonts.load('700 40px \"'+f+'\"'))).then(r=>r.every(f=>f.length))"):raise SystemExit('A font did not load.')
    page.wait_for_timeout(200)
    return Image.open(io.BytesIO(page.screenshot(omit_background=True)))

def main():
    here=Path(__file__).parent
    with sync_playwright() as play:
        page=play.chromium.launch(channel='chrome').new_page(device_scale_factor=1.25)
        for name,draw in(('hero',hero),('checked',checked)):
            for phone in(False,True):
                for dark in(False,True):
                    w,h,body=draw(colours(dark),phone)
                    file=here/f"{name}{'-mobile' if phone else ''}-{'dark' if dark else 'light'}.webp"
                    render(page,w,h,body,28).save(file,quality=88,method=6);print(file.name,file.stat().st_size//1024,'KB')
        w,h,body=social(colours(True));file=here/'social.png'
        render(page,w,h,body,0).convert('RGB').resize((1280,640),Image.LANCZOS).save(file,optimize=True);print(file.name,file.stat().st_size//1024,'KB')

if __name__=='__main__':main()
