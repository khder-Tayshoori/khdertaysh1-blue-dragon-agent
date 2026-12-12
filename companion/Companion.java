package dev.bluedragon.companion;

import android.Manifest;
import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.*;
import android.speech.RecognizerIntent;
import android.text.InputType;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import java.io.ByteArrayInputStream;
import java.util.ArrayList;
import org.json.JSONObject;

/** Thin, foreground companion. No account, disk permissions or native JS interface. */
public class Companion extends Activity {
    private static final String CHANNEL = "studio";
    private static final int PICK = 10, VOICE = 11, SAVE = 12, CAMERA_PREVIEW = 13;
    private WebView cameraPage;
    protected LinearLayout root;
    private EditText address;
    private TextView info;
    protected WebView page;
    private VoiceController voice;
    private String draft, lastStatus = "";
    private Uri shared;
    private ValueCallback<Uri[]> selected;
    private byte[] pendingExport;
    private boolean notices;
    private final Handler handler = new Handler(Looper.getMainLooper());

    protected void message(String text) {
        Toast.makeText(this, text, Toast.LENGTH_LONG).show();
    }

    private void button(LinearLayout parent, String title, Runnable action) {
        Button b = new Button(this);
        b.setText(title);
        b.setAllCaps(false);
        b.setOnClickListener(v -> action.run());
        parent.addView(b);
    }

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.rgb(8,17,32));
        root.setOnApplyWindowInsetsListener((v,insets) -> {
            v.setPadding(12,insets.getSystemWindowInsetTop(),12,insets.getSystemWindowInsetBottom());
            return insets;
        });
        setContentView(root);
        getSystemService(NotificationManager.class).createNotificationChannel(
            new NotificationChannel(CHANNEL, "Studio tasks", NotificationManager.IMPORTANCE_DEFAULT));
        home();
        receive(getIntent());
    }

    protected void home() {
        cameraPage=null;
        if (voice!=null) { voice.close();voice=null; }
        handler.removeCallbacks(watch);
        if (selected != null) selected.onReceiveValue(null);
        selected = null;
        pendingExport = null;
        root.removeAllViews();
        if (page != null) {
            page.stopLoading();
            page.clearHistory();
            page.destroy();
            page = null;
        }
        lastStatus = "";
        if (standalone()) { mobileHome(); return; }
        info = new TextView(this);
        info.setTextSize(18);
        info.setPadding(18,48,18,24);
        info.setText("Blue Dragon Studio\n\nIn Termux, start blue-dragon studio --no-open. Paste the private address printed by your own process. Keep Termux running.");
        root.addView(info);
        address = new EditText(this);
        address.setHint("http://127.0.0.1:…/#…");
        address.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        address.setSingleLine(true);
        address.setSaveEnabled(false);
        address.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        root.addView(address);
        button(root, "Connect on this phone", this::connect);
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        receive(intent);
    }

    private void receive(Intent intent) {
        if (!Intent.ACTION_SEND.equals(intent.getAction())) return;
        String mime = intent.getType();
        if ("text/plain".equals(mime)) {
            String text = intent.getStringExtra(Intent.EXTRA_TEXT);
            if (text != null && text.length() <= 32000) {
                draft = text;
                message("Text received. Tap Insert to review before sending.");
            }
        } else if (mime != null && mime.startsWith("image/")) {
            Object raw = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if (raw instanceof Uri && "content".equals(((Uri)raw).getScheme()) &&
                    (intent.getFlags() & Intent.FLAG_GRANT_READ_URI_PERMISSION) != 0) {
                shared = (Uri)raw;
                message("Image received. Select Before or After in Compare to review it.");
            }
        }
    }

    private void insert() {
        if (draft == null || page == null) { message("Share some text or dictate a message first."); return; }
        page.evaluateJavascript("(()=>{const f=document.getElementById(document.querySelector('[data-page=Talk]:not([hidden])')?'say':'prompt');if(!f)return false;" +
            "f.value += (f.value?'\\n':'')+"+JSONObject.quote(draft)+";return true})()", ok -> {
                if ("true".equals(ok)) { draft = null; message("Draft inserted for review."); }
            });
    }

    protected boolean standalone() { return false; }
    protected void mobileHome() {}
    protected WebResourceResponse bundled(WebResourceRequest request) { return null; }
    protected boolean mobilePrompt(WebView view,String key,String value) { return false; }
    protected void returnHome() { home(); }

    private void connect() {
        String raw = address.getText().toString().trim();
        if (!raw.matches("http://127\\.0\\.0\\.1:[1-9][0-9]{0,4}/#[A-Za-z0-9_-]{43}") ||
                Uri.parse(raw).getPort() > 65535) {
            message("Use the full Studio address from this device.");
            return;
        }
        address.setText("");
        attachStudio(raw);
    }

    protected final void attachStudio(String raw) {
        final String base = standalone() ? raw : raw.substring(0, raw.indexOf('#'));
        root.removeAllViews();
        HorizontalScrollView scroll = new HorizontalScrollView(this);
        LinearLayout bar = new LinearLayout(this);
        scroll.addView(bar);
        root.addView(scroll);
        button(bar, "Insert", this::insert);
        if (!standalone()) button(bar, "Dictate", () -> {
            Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
            i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
            i.putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true);
            try { startActivityForResult(i, VOICE); }
            catch (ActivityNotFoundException e) { message("No speech app installed"); }
        });
        button(bar, "Alerts", () -> {
            notices = !notices;
            if (notices && Build.VERSION.SDK_INT >= 33 &&
                    checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
                requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 2);
            message(notices ? "Alerts requested while connected" : "Alerts off");
        });
        if (standalone()) button(bar, "Home", this::returnHome);
        else button(bar, "Disconnect", () -> new AlertDialog.Builder(this)
                .setMessage("Disconnect and discard unsaved drafts?")
                .setPositiveButton("Disconnect", (d,i) -> { shared=null; draft=null; home(); })
                .setNegativeButton("Stay",null).show());

        page = new WebView(this);
        voice = new VoiceController(this,page);
        page.setSaveEnabled(false);
        WebSettings settings = page.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        if (standalone()) {
            settings.setBlockNetworkLoads(true);
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
            settings.setSupportMultipleWindows(false);
            settings.setJavaScriptCanOpenWindowsAutomatically(false);
        }
        page.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                return true;
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                if (standalone()) return bundled(r);
                String url = r.getUrl().toString();
                if (url.equals(base+"talk.js") || url.equals(base+"apps.js") || url.equals(base) || url.equals(raw) || url.equals(base+"api") || url.equals(base+"app.js") ||
                        url.equals(base+"desk.js") || url.equals(base+"core.js") || url.equals(base+"studio.js") || url.equals(base+"app.css"))
                    return null;
                return new WebResourceResponse("text/plain","UTF-8",new ByteArrayInputStream(new byte[0]));
            }
        });
        page.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> callback,
                                                        FileChooserParams params) {
                if (selected != null) selected.onReceiveValue(null);
                selected = callback;
                boolean image = String.join(",",params.getAcceptTypes()).contains("image/");
                if (image && shared != null) {
                    new AlertDialog.Builder(Companion.this).setMessage("Use the image you shared with Studio?")
                        .setPositiveButton("Use image",(d,i) -> { finishPick(shared); shared = null; })
                        .setNegativeButton("Cancel",(d,i) -> finishPick(null))
                        .setOnCancelListener(d -> finishPick(null)).show();
                } else {
                    Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                        .setType(image?"image/*":"*/*");
                    try { startActivityForResult(i, PICK); }
                    catch (ActivityNotFoundException ex) { finishPick(null); }
                }
                return true;
            }
            @Override public boolean onJsPrompt(WebView view, String url, String key, String value, JsPromptResult result) {
                if (!base.equals(url) || view!=page) {result.cancel();return true;}
                if (standalone() && mobilePrompt(view,key,value)) {result.cancel();return true;}
                if ("studio-voice".equals(key)) {
                    result.cancel();
                    try {
                        JSONObject command=new JSONObject(value);
                        view.post(()->{if (view==page && voice!=null) voice.handle(command);});
                    } catch (Exception ignore) { message("Invalid speech action"); }
                    return true;
                }
                if ("studio-camera".equals(key)) {
                    result.cancel();
                    if (view!=page || cameraPage!=null) return true;
                    new AlertDialog.Builder(Companion.this).setTitle("Capture one photo?")
                        .setMessage("Use the camera app to return a preview. Check it before pressing Ask.")
                        .setPositiveButton("Open camera",(d,i)->{
                            if (view!=page || cameraPage!=null) return;
                            cameraPage=view;
                            try {
                                startActivityForResult(new Intent(android.provider.MediaStore.ACTION_IMAGE_CAPTURE),CAMERA_PREVIEW);
                            } catch (RuntimeException ex) {
                                cameraPage=null;
                                message("Camera unavailable. Choose a photo instead.");
                            }
                        }).setNegativeButton("Cancel",null).show();
                    return true;
                }
                if ("studio-connect".equals(key)) {
                    result.cancel();
                    if (value==null || !value.startsWith("https://connect.composio.dev/link/")) return true;
                    Uri link=Uri.parse(value);
                    if (!"connect.composio.dev".equals(link.getHost())) return true;
                    new AlertDialog.Builder(Companion.this).setTitle("Link account?")
                        .setMessage("Continue in your browser with Composio. Check the requested permissions.")
                        .setPositiveButton("Continue",(d,i)->{
                            try { startActivity(new Intent(Intent.ACTION_VIEW,link)); }
                            catch (ActivityNotFoundException ex) {message("Install a browser first");}
                        }).setNegativeButton("Cancel",null).show();
                    return true;
                }
                if ("studio-print".equals(key)) {
                    result.cancel();
                    android.print.PrintManager printer = getSystemService(android.print.PrintManager.class);
                    if (printer == null) message("Printing unavailable on this device");
                    else printer.print("Blue Dragon review", view.createPrintDocumentAdapter("Blue Dragon review"),
                            new android.print.PrintAttributes.Builder().build());
                    return true;
                }
                if (!"studio-save".equals(key) || value == null) return false;
                result.cancel();
                if (pendingExport != null || value.length() > 4000000) return true;
                int split = value.indexOf(':');
                if (split < 1 || split > 64) return true;
                String file = value.substring(0,split);
                if (!file.matches("[a-z-]+\\.(bdst|html|patch|md|ics)") &&
                        !(standalone() && file.matches("[a-zA-Z0-9_-][a-zA-Z0-9._-]{0,61}\\.txt"))) return true;
                try {
                    pendingExport = android.util.Base64.decode(value.substring(split+1),0);
                    Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                        .setType("application/octet-stream").putExtra(Intent.EXTRA_TITLE,file);
                    startActivityForResult(i,SAVE);
                } catch (RuntimeException ex) { pendingExport=null; message("Cannot save file"); }
                return true;
            }
        });
        settings.setUserAgentString(settings.getUserAgentString()+" BlueDragonCompanion/1"+(standalone()?" BlueDragonMobile/1":""));
        root.addView(page, new LinearLayout.LayoutParams(-1,0,1));
        page.loadUrl(raw);
        handler.postDelayed(watch,1200);
    }

    private void finishPick(Uri uri) {
        if (selected != null)
            selected.onReceiveValue(uri!=null && "content".equals(uri.getScheme()) ? new Uri[]{uri} : null);
        selected = null;
    }

    @Override protected void onActivityResult(int code, int result, Intent data) {
        super.onActivityResult(code,result,data);
        boolean ok = result==RESULT_OK && data!=null;
        if (code==CAMERA_PREVIEW) {
            WebView target=cameraPage;cameraPage=null;
            if (!ok || target==null || target!=page) return;
            try {
                Object photo=data.getExtras()==null?null:data.getExtras().get("data");
                if (!(photo instanceof android.graphics.Bitmap)) {
                    message("No camera thumbnail. Choose a photo instead.");return;
                }
                android.graphics.Bitmap frame=(android.graphics.Bitmap)photo;
                java.io.ByteArrayOutputStream bytes=new java.io.ByteArrayOutputStream();
                if ((long)frame.getWidth()*frame.getHeight()>2000000 ||
                        !frame.compress(android.graphics.Bitmap.CompressFormat.JPEG,85,bytes) || bytes.size()>512000) {
                    message("Choose the photo from the image picker instead.");return;
                }
                String image=android.util.Base64.encodeToString(bytes.toByteArray(),android.util.Base64.NO_WRAP);
                target.evaluateJavascript("window.dragonPhoto?.("+JSONObject.quote(image)+")",null);
            } catch (RuntimeException ex) { message("Unable to read camera thumbnail"); }
        }
        if (code==PICK) finishPick(ok ? data.getData() : null);
        if (code==VOICE && ok) {
            ArrayList<String> words = data.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS);
            if (words!=null && !words.isEmpty()) { draft = words.get(0); insert(); }
        }
        if (code==SAVE) {
            byte[] bytes = pendingExport;
            pendingExport = null;
            if (ok && data.getData()!=null && bytes!=null && "content".equals(data.getData().getScheme())) {
                try (java.io.OutputStream out = getContentResolver().openOutputStream(data.getData())) {
                    out.write(bytes);
                    message("Export saved");
                } catch (Exception ex) { message("Export failed"); }
            }
        }
    }

    private final Runnable watch = new Runnable() {
        public void run() {
            if (page == null) return;
            if (notices) page.evaluateJavascript("document.getElementById('status')?.textContent", state -> {
                if (state == null || page==null || state.equals(lastStatus)) return;
                boolean done = lastStatus.contains("Working") && state.contains("Ready");
                lastStatus = state;
                if (!done && !state.contains("Waiting for approval")) return;
                NotificationManager nm = getSystemService(NotificationManager.class);
                if (!nm.areNotificationsEnabled()) return;
                Intent launch = new Intent(Companion.this, Companion.class)
                    .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
                PendingIntent open = PendingIntent.getActivity(Companion.this,0,launch,PendingIntent.FLAG_IMMUTABLE);
                nm.notify(1,new Notification.Builder(Companion.this,CHANNEL)
                    .setSmallIcon(android.R.drawable.ic_dialog_info).setContentTitle("Blue Dragon")
                    .setContentText(done?"Task ended. Review the result.":"Open Studio to review a request.")
                    .setContentIntent(open).setAutoCancel(true).build());
            });
            handler.postDelayed(this,1200);
        }
    };
    @Override public void onRequestPermissionsResult(int code,String[] permissions,int[] grants) {
        super.onRequestPermissionsResult(code,permissions,grants);
        if (code==VoiceController.MIC && voice!=null)
            voice.permission(grants.length>0 && grants[0]==PackageManager.PERMISSION_GRANTED);
    }
    @Override protected void onStop() {
        if (voice!=null) voice.leave();
        super.onStop();
    }
    @Override protected void onDestroy() {
        if (voice!=null) voice.close();
        handler.removeCallbacks(watch);
        if (page!=null) { root.removeView(page); page.destroy(); page=null; }
        super.onDestroy();
    }
}
