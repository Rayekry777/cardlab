#version 300 es
precision highp float;
in vec2 uv;
out vec4 pixel;
uniform vec2 tilt;
uniform vec3 tint;
uniform vec3 response;
uniform float aspect;
uniform int mode;
uniform int detail;
uniform sampler2D pattern;
uniform bool engraved;
const float tau = 6.2831853;
float noise(vec2 p){vec3 s=fract(vec3(p.xyx)*vec3(.1031,.103,.0973));s+=dot(s,s.yzx+33.33);return fract((s.x+s.y)*s.z);}
vec3 spectrum(float x){return .53+.47*cos(tau*(vec3(0.,.67,.34)+x));}
void main(){
 vec2 p=(uv-.5)*vec2(1.,aspect);
 vec2 cell=p*vec2(10.,9.); float facet=0.,relief=0.,engraving=0.;
 float fine=1.-smoothstep(.01,.035,fwidth(p.x));
 if(mode==2||mode==6){
  vec2 q=cell+vec2(cell.y*.51,0.);
  if(mode==6)q*=2.65;
  vec2 r=fract(q);
  facet=noise(floor(q)+step(r.x,r.y)*17.)-.5;
  relief=facet*.5;
  engraving=1.-smoothstep(.0,.045,min(abs(r.x-r.y),min(r.x,r.y)));
 }else if(mode==3){
  float line=cell.y*2.5+sin(cell.x*.92+cell.y*.5)*.75;
  facet=.27*sin(line*2.3); relief=.35*sin(line*tau); engraving=pow(.5+.5*cos(line*tau),6.);
 }else if(mode==5){
  vec2 c=fract(cell*.72)-.5;
  float theta=atan(c.y,c.x+1e-6)+length(c)*6.+dot(tilt,vec2(1.1,-.5));
  facet=.56*cos(theta);relief=.35*sin(theta*14.);engraving=.4+.4*cos(theta*26.);
 }
 vec2 normal=vec2(relief,facet)*response.z;
 if(engraved){
  float h=texture(pattern,uv).r;
  normal+=vec2(dFdx(h),dFdy(h))*response.z;
  engraving+=h*.4;
 }
 vec2 light=tilt*.82+vec2(.23,-.14);
 vec2 v=p+light+normal*.46;
 float axis=dot(v,normalize(vec2(.88,.48)));
 float rough=response.y;
 float stripe=exp(-axis*axis/(.018+rough*.14));
 // Soft rectangular emitter reflected by a rough microfacet normal.
 vec3 N=normalize(vec3(normal*.65,1.));
 vec3 V=normalize(vec3(tilt*.75,1.));
 vec3 L=normalize(vec3(p*1.65+light*.52,1.));
 float nh=max(dot(N,normalize(L+V)),0.);
 float a2=max(.014,rough*rough*.55);
 float denom=nh*nh*(a2-1.)+1.;
 float spec=clamp(a2*a2/(denom*denom),0.,1.);
 float fresnel=.05+.95*pow(1.-clamp(dot(N,V),0.,1.),5.);
 float sheen=pow(max(0.,1.-abs(axis)*.92),3.)+ .4*exp(-pow(abs(axis-.68),2.)*20.);
 float angle=dot(p,vec2(.73,-.42))+dot(tilt,vec2(-.81,.56))+facet*.68;
 vec3 iridescent=spectrum(angle+.16*sin(p.y*5.+tilt.x));
 float groove=detail>1?fine*(.5+.5*sin(uv.y*900.+facet*34.)):0.;
 float sparkle=0.;
 if(detail>=3 && (mode==5||mode==6)){
   vec2 q=uv*vec2(94.,133.);
   float r=noise(floor(q));
   sparkle=smoothstep(.975,1.,r)*pow(max(0.,1.-length(fract(q)-.5)*2.),3.)*stripe;
 }
 vec3 metal=mix(tint,iridescent,mode==4?.14:(mode==0?.035:.78));
 if(mode==0)metal=mix(metal,vec3(.945,.962,1.),.78);
 if(mode==5)metal=mix(metal,vec3(1.,.64,.11),.63);
 float energy=.12+sheen*.36+stripe*.74+spec*.56+engraving*.21+groove*.045;
 vec3 linear=metal*energy+vec3(spec*(.33+fresnel)+engraving*.13+sparkle*1.3);
 vec3 radiance=pow(clamp(linear,0.,1.),vec3(.45455));
 pixel=vec4(radiance,clamp(response.x*(.28+stripe*.52+spec*.28+sparkle+.2*abs(facet)),0.,.95));
}