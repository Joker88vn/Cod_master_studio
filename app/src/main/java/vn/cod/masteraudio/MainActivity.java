package vn.cod.masteraudio;
import android.app.Activity;import android.os.Bundle;import android.content.*;import android.net.Uri;import android.webkit.*;import java.io.*;import android.util.Base64;
public class MainActivity extends Activity {
 WebView w; ValueCallback<Uri[]> picker; File temp; OutputStream pending;
 void toast(String s){runOnUiThread(()->android.widget.Toast.makeText(this,s,0).show());}
 @Override public void onCreate(Bundle b){super.onCreate(b);w=new WebView(this);setContentView(w);w.getSettings().setJavaScriptEnabled(true);w.getSettings().setAllowFileAccess(false);w.getSettings().setAllowContentAccess(true);w.getSettings().setMediaPlaybackRequiresUserGesture(true);
 w.addJavascriptInterface(new Object(){
 @JavascriptInterface public String begin(){try{if(pending!=null)pending.close();temp=new File(getCacheDir(),"COD_Master.wav");pending=new BufferedOutputStream(new FileOutputStream(temp));return "";}catch(Exception e){return e.toString();}}
 @JavascriptInterface public String chunk(String data){try{pending.write(Base64.decode(data,Base64.DEFAULT));return "";}catch(Exception e){return e.toString();}}
 @JavascriptInterface public String finish(){try{pending.close();pending=null;runOnUiThread(()->{Intent i=new Intent(Intent.ACTION_CREATE_DOCUMENT);i.setType("audio/wav");i.addCategory(Intent.CATEGORY_OPENABLE);i.putExtra(Intent.EXTRA_TITLE,"COD_Master.wav");startActivityForResult(i,2);});return "";}catch(Exception e){return e.toString();}}
 },"Native");
 w.setWebViewClient(new WebViewClient(){@Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest r){return true;}});
 w.setWebChromeClient(new WebChromeClient(){@Override public boolean onShowFileChooser(WebView v,ValueCallback<Uri[]> c,FileChooserParams p){if(picker!=null)picker.onReceiveValue(null);picker=c;try{Intent i=new Intent(Intent.ACTION_OPEN_DOCUMENT);i.setType("audio/*");i.addCategory(Intent.CATEGORY_OPENABLE);i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE,true);startActivityForResult(i,1);}catch(Exception e){picker.onReceiveValue(null);picker=null;}return true;}});
 w.loadUrl("file:///android_asset/index.html");}
 @Override protected void onActivityResult(int r,int s,Intent d){super.onActivityResult(r,s,d);if(r==1&&picker!=null){Uri[] a=null;if(s==RESULT_OK&&d!=null){ClipData c=d.getClipData();if(c!=null){a=new Uri[c.getItemCount()];for(int i=0;i<a.length;i++)a[i]=c.getItemAt(i).getUri();}else if(d.getData()!=null)a=new Uri[]{d.getData()};}picker.onReceiveValue(a);picker=null;}if(r==2){if(s==RESULT_OK&&d!=null&&temp!=null){final Uri dest=d.getData();final File src=temp;new Thread(()->{try(InputStream in=new FileInputStream(src);OutputStream out=getContentResolver().openOutputStream(dest)){byte[] buf=new byte[65536];int n;while((n=in.read(buf))!=-1)out.write(buf,0,n);toast("Đã lưu WAV");}catch(Exception e){toast(e.toString());}}).start();}}}
 @Override protected void onDestroy(){try{if(pending!=null)pending.close();}catch(Exception e){}if(w!=null)w.destroy();super.onDestroy();}
}