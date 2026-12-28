// Writes the shapes of Material 3's loading indicator: seven polygons of androidx.compose.material3
// 1.5.0-beta01 (MaterialShapes.kt, Apache-2.0), and the curves of the seven morphs between them.
// The library that Compose itself uses does the work, so nothing here is drawn by eye.
//   java -cp graphics-shapes-desktop-1.0.1.jar;collection-jvm-1.4.5.jar;kotlin-stdlib-2.1.0.jar \
//     scripts/LoadingShapes.java > src/platform/loading-shapes.json
//   pnpm exec vp fmt --write src/platform/loading-shapes.json
import androidx.graphics.shapes.*;
import java.lang.reflect.*;
import java.util.*;

public class LoadingShapes {
  record P(float x, float y, float r) {}
  static PointTransformer tf(double a, float sx, float sy) {
    float c=(float)Math.cos(Math.toRadians(a)), s=(float)Math.sin(Math.toRadians(a));
    return (PointTransformer) Proxy.newProxyInstance(LoadingShapes.class.getClassLoader(), new Class<?>[]{PointTransformer.class},
      (p,m,v)->{ float x=(Float)v[0]*sx,y=(Float)v[1]*sy; float X=x*c-y*s,Y=x*s+y*c;
        return ((long)Float.floatToRawIntBits(X)<<32)|(Float.floatToRawIntBits(Y)&0xffffffffL); });
  }
  static float rad(float d){return d/360f*2*(float)Math.PI;}
  static RoundedPolygon custom(int reps, boolean mirror, P... pts){
    List<P> out=new ArrayList<>(); float C=.5f; int n=pts.length;
    if(mirror){
      float[] an=new float[n],di=new float[n];
      for(int i=0;i<n;i++){float dx=pts[i].x-C,dy=pts[i].y-C; an[i]=(float)Math.atan2(dy,dx)*180f/(float)Math.PI; di[i]=(float)Math.sqrt(dx*dx+dy*dy);}
      int ar=reps*2; float sec=360f/ar;
      for(int k=0;k<ar;k++) for(int ix=0;ix<n;ix++){ int i=k%2==0?ix:n-1-ix;
        if(i>0||k%2==0){ float a=rad(sec*k+(k%2==0?an[i]:sec-an[i]+2*an[0]));
          out.add(new P((float)Math.cos(a)*di[i]+C,(float)Math.sin(a)*di[i]+C,pts[i].r)); } }
    } else for(int k=0;k<n*reps;k++){ P p=pts[k%n]; float a=rad((k/n)*360f/reps); float x=p.x-C,y=p.y-C; float c=(float)Math.cos(a),s=(float)Math.sin(a);
      out.add(new P(x*c-y*s+C,x*s+y*c+C,p.r)); }
    float[] v=new float[out.size()*2]; List<CornerRounding> r=new ArrayList<>();
    for(int i=0;i<out.size();i++){v[2*i]=out.get(i).x;v[2*i+1]=out.get(i).y;r.add(new CornerRounding(out.get(i).r,0f));}
    return RoundedPolygonKt.RoundedPolygon(v,CornerRounding.Unrounded,r,C,C);
  }
  static P p(double x,double y,double r){return new P((float)x,(float)y,(float)r);}
  static String nums(List<Cubic> cs){ StringBuilder b=new StringBuilder("[");
    Cubic f=cs.get(0); n(b,f.getAnchor0X());n(b,f.getAnchor0Y());
    for(Cubic c:cs){n(b,c.getControl0X());n(b,c.getControl0Y());n(b,c.getControl1X());n(b,c.getControl1Y());n(b,c.getAnchor1X());n(b,c.getAnchor1Y());}
    b.setLength(b.length()-1); return b.append("]").toString(); }
  static void n(StringBuilder b,float v){ double d=Math.round(v*1e4)/1e4; String s=String.valueOf(d); if(s.endsWith(".0"))s=s.substring(0,s.length()-2); b.append(s).append(','); }
  public static void main(String[] z){
    RoundedPolygon.Companion K=RoundedPolygon.Companion;
    RoundedPolygon[] s={
      custom(10,false,p(.193,.277,.053),p(.176,.055,.053)),
      ShapesKt.star(K,9,1f,.8f,new CornerRounding(.5f,0f)).transformed(tf(-90,1,1)),
      custom(1,true,p(.5,-.009,.172),p(1.03,.365,.164),p(.828,.97,.169)),
      custom(2,true,p(.961,.039,.426),p(1.001,.428,0),p(1,.609,1)),
      ShapesKt.star(K,8,1f,.8f,new CornerRounding(.15f,0f)),
      custom(4,false,p(1.237,1.236,.258),p(.5,.918,.233)),
      ShapesKt.circle(K).transformed(tf(0,1,.64f)).transformed(tf(-45,1,1)) };
    float scale=1; for(int i=0;i<s.length;i++){ s[i]=s[i].normalized(); float[] b=s[i].calculateBounds(new float[4]),m=s[i].calculateMaxBounds(new float[4]);
      scale=Math.min(scale,Math.max((b[2]-b[0])/(m[2]-m[0]),(b[3]-b[1])/(m[3]-m[1]))); }
    StringBuilder o=new StringBuilder("{\"scale\":"+(Math.round(scale*1e5)/1e5)+",\"morphs\":[");
    for(int i=0;i<s.length;i++){ Morph m=new Morph(s[i],s[(i+1)%s.length]);
      List<Cubic> a=m.asCubics(0f),b=m.asCubics(1f);
      o.append(i>0?",":"").append("{\"from\":"+nums(a)+",\"to\":"+nums(b)+"}"); }
    System.out.println(o.append("]}"));
  }
}
