package dev.bluedragon.companion;

import android.app.ActivityManager;
import android.app.AlertDialog;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.text.InputType;
import android.util.Base64;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.widget.*;
import dev.bluedragon.mobile.R;
import dev.bluedragon.mobile.BuildConfig;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.*;
import org.json.JSONArray;
import org.json.JSONObject;

public final class MobileActivity extends Companion {
    static {
        System.loadLibrary("dragon_studio");
        System.loadLibrary("dragon_bridge");
    }
    private static native byte[] requestNative(int mode,byte[] data);
    private static final String BASE="https://appassets.androidplatform.net/";
    private static final String INDEX=BASE+"index.html";
    private static final String ISSUES="https://github.com/khder-Tayshoori/khdertaysh1-blue-dragon-agent/issues/new";
    private static final String[] PROVIDERS={"offline","kilo","openai","openrouter"};
    private static final String[] NAMES={"Local workspace","Kilo · free models","OpenAI","OpenRouter"};
    private static final int INK=0xffedf6ff,MUTED=0xffb3c7dc,ACCENT=0xff65e0f5;
    private static final ThreadPoolExecutor POOL=new ThreadPoolExecutor(3,3,60,TimeUnit.SECONDS,new ArrayBlockingQueue<>(16));
    private JSONObject config=new JSONObject();
    private boolean broken,starting,ready;
    private long epoch;
    private LinearLayout screen;
    private String project="MyProject";
    private TextView status;
    private boolean arabic;
    private String tr(String en,String ar){return arabic?ar:en;}

    @Override protected void onCreate(Bundle state){
        super.onCreate(state);
        if(BuildConfig.CATALOG) {
            getWindow().clearFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE);
            catalogCard(false);
            catalogCard(true);
        }
        if(android.os.Build.VERSION.SDK_INT>=33)
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT,this::back);
    }
    // Render the app's own brand artwork at store dimensions. No user data is used.
    private void catalogCard(boolean wide){
        int w=wide?1024:512,h=wide?500:512;
        android.graphics.Bitmap frame=android.graphics.Bitmap.createBitmap(w,h,android.graphics.Bitmap.Config.ARGB_8888);
        android.graphics.Canvas canvas=new android.graphics.Canvas(frame);
        android.graphics.Paint paint=new android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG);
        paint.setShader(new android.graphics.LinearGradient(0,0,w,h,0xff051225,0xff113b61,android.graphics.Shader.TileMode.CLAMP));
        canvas.drawRect(0,0,w,h,paint);paint.setShader(null);
        android.graphics.drawable.Drawable logo=getDrawable(R.drawable.dragon_logo);
        if(wide){
            paint.setColor(ACCENT);paint.setTextSize(23);paint.setLetterSpacing(.18f);
            canvas.drawText("M O B I L E",76,154,paint);
            paint.setLetterSpacing(-.035f);paint.setTextSize(83);paint.setColor(INK);
            paint.setTypeface(Typeface.create("sans-serif",Typeface.BOLD));
            canvas.drawText("Blue Dragon",70,256,paint);
            paint.setTypeface(Typeface.create("sans-serif",Typeface.NORMAL));
            paint.setTextSize(32);paint.setLetterSpacing(0);paint.setColor(0xffbbdaef);
            canvas.drawText("Code, plan and talk on Android",74,326,paint);
            logo.setBounds(566,35,996,465);
        } else logo.setBounds(27,27,485,485);
        logo.draw(canvas);
        try(OutputStream out=openFileOutput(wide?"feature.png":"icon.png",MODE_PRIVATE)){
            frame.compress(android.graphics.Bitmap.CompressFormat.PNG,100,out);
        }catch(IOException e){throw new IllegalStateException("Catalog artwork unavailable",e);}
        finally{frame.recycle();}
    }
    private void back(){
        if(page!=null)returnHome();
        else if(!starting && status!=null && !status.isAttachedToWindow())dashboard();
        else if(!starting)finish();
    }
    @Override protected boolean standalone(){return true;}
    @Override protected void mobileHome() {
        epoch++;
        starting=false;
        arabic="ar".equals(Locale.getDefault().getLanguage());
        if(!ready){
            try{config=Vault.open(this);}catch(Exception bad){broken=true;}
            project=config.optString("project","MyProject");ready=true;
        }
        dashboard();
    }
    private int dp(int n){return Math.round(n*getResources().getDisplayMetrics().density);}
    private GradientDrawable bg(int fill,int stroke,int radius){
        GradientDrawable g=new GradientDrawable();
        g.setColor(fill);g.setCornerRadius(dp(radius));g.setStroke(dp(1),stroke);return g;
    }
    private void add(LinearLayout parent,View item,int gap){
        LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(-1,-2);
        p.topMargin=dp(gap);parent.addView(item,p);
    }
    private void sheet() {
        root.removeAllViews();
        ScrollView scroll=new ScrollView(this);scroll.setFillViewport(true);
        screen=new LinearLayout(this);screen.setOrientation(LinearLayout.VERTICAL);
        screen.setPadding(dp(14),dp(18),dp(14),dp(26));scroll.addView(screen);
        root.addView(scroll,new LinearLayout.LayoutParams(-1,-1));
    }
    private LinearLayout card(){
        LinearLayout c=new LinearLayout(this);c.setOrientation(LinearLayout.VERTICAL);
        c.setPadding(dp(16),dp(12),dp(16),dp(16));c.setBackground(bg(0xff0f1f34,0xff233e58,19));
        add(screen,c,15);return c;
    }
    private TextView label(LinearLayout parent,String title,int size,int color,boolean bold){
        TextView t=new TextView(this);t.setText(title);t.setTextColor(color);t.setTextSize(size);
        t.setLineSpacing(dp(2),1);t.setTypeface(Typeface.create("sans-serif",bold?Typeface.BOLD:Typeface.NORMAL));
        add(parent,t,6);return t;
    }
    private Button action(LinearLayout p,String title,boolean primary,Runnable task){
        Button b=new Button(this);b.setAllCaps(false);b.setText(title);b.setTextSize(16);
        b.setTextColor(primary?0xff042338:INK);b.setMinHeight(dp(51));
        b.setBackground(bg(primary?ACCENT:0xff142c47,primary?ACCENT:0xff34516c,13));
        b.setPadding(dp(12),dp(9),dp(12),dp(9));b.setOnClickListener(v->{if(!starting)task.run();});
        add(p,b,11);return b;
    }
    private EditText field(LinearLayout p,String title,String value,boolean secret){
        label(p,title,14,MUTED,true);
        EditText e=new EditText(this);e.setSingleLine(true);e.setSaveEnabled(false);
        e.setTextDirection(View.TEXT_DIRECTION_LTR);
        e.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        e.setInputType(InputType.TYPE_CLASS_TEXT|(secret?InputType.TYPE_TEXT_VARIATION_PASSWORD:InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS));
        e.setText(value);e.setTextSize(16);e.setTextColor(INK);
        e.setBackground(bg(0xff071424,0xff37536a,10));e.setPadding(dp(12),dp(13),dp(12),dp(13));
        add(p,e,7);return e;
    }
    private void title(String caption){
        sheet();action(screen,tr("‹   Home","الرئيسية   ›"),false,this::dashboard);
        label(screen,caption,26,INK,true);
    }
    private int selected(){
        int idx=Arrays.asList(PROVIDERS).indexOf(config.optString("provider","offline"));
        return Math.max(0,idx);
    }
    private void dashboard(){
        sheet();
        LinearLayout brand=new LinearLayout(this);brand.setGravity(Gravity.CENTER_VERTICAL);
        ImageView icon=new ImageView(this);icon.setImageResource(R.drawable.dragon_logo);
        brand.addView(icon,new LinearLayout.LayoutParams(dp(70),dp(70)));
        LinearLayout text=new LinearLayout(this);text.setOrientation(LinearLayout.VERTICAL);
        text.setPadding(dp(9),0,dp(9),0);brand.addView(text,new LinearLayout.LayoutParams(0,-2,1));
        label(text,"BLUE DRAGON",22,INK,true);
        label(text,"M O B I L E    /    1.0",12,ACCENT,true);add(screen,brand,2);
        if(broken){
            label(screen,tr("Settings unavailable. Reset settings to reopen local projects.","تعذّرت قراءة الإعدادات. أعد ضبطها لفتح المشاريع."),16,MUTED,false);
            action(screen,tr("Reset settings","إعادة ضبط الإعدادات"),true,this::forget);return;
        }
        LinearLayout work=card();
        label(work,tr("CURRENT PROJECT","المشروع الحالي"),12,ACCENT,true);
        label(work,project,25,INK,true);
        label(work,tr("Edit code, organize your day and review changes on this device.",
            "حرّر ملفاتك ونظّم يومك وراجع التغييرات على جهازك."),15,MUTED,false);
        action(work,tr("Open Studio","افتح الاستوديو"),true,()->launch("Today"));
        action(work,tr("Talk to Dragon","احكِ مع دراغن"),false,()->launch("Talk"));
        action(work,tr("Choose or create project","اختر مشروعاً أو أنشئ مشروعاً"),false,this::projects);
        status=label(work,"",13,ACCENT,false);
        LinearLayout prefs=card();
        int idx=selected();
        label(prefs,tr("MODEL & CONNECTIONS","النموذج والربط"),12,ACCENT,true);
        label(prefs,idx==0?tr("Local workspace","مساحة محلية"):NAMES[idx],20,INK,true);
        label(prefs,idx==0?tr("Files, tasks and reminders work now. Choose a provider for AI answers.",
            "الملفات والمهام جاهزة. اختر مزوّداً لردود الذكاء الاصطناعي."):
            tr("Submitted messages go to the selected provider.","تُرسل رسائلك إلى المزوّد المختار."),15,MUTED,false);
        action(prefs,tr("Model settings","إعدادات النموذج"),false,this::models);
        action(prefs,tr("Connected apps","الحسابات المرتبطة"),false,this::accounts);
        action(screen,tr("Privacy, support & data","الخصوصية والدعم والبيانات"),false,this::privacy);
    }
    private void projects(){
        title(tr("Projects","المشاريع"));
        LinearLayout p=card();
        EditText name=field(p,tr("Name · A–Z, 0–9, _ or -","اسم بحروف لاتينية وأرقام أو _ أو -"),"",false);
        action(p,tr("Use project","اختيار المشروع"),true,()->selectProject(name.getText().toString().trim()));
        String[] entries=new File(getFilesDir(),"projects").list();
        if(entries!=null){
            Arrays.sort(entries);
            for(String item:entries)if(item.matches("[A-Za-z0-9_-]{1,40}"))
                action(screen,item,false,()->selectProject(item));
        }
    }
    private void selectProject(String name){
        if(!name.matches("[a-zA-Z0-9_-]{1,40}")){message(tr("Use 1–40 letters, digits, _ or -","اختر اسماً من ١ إلى ٤٠ حرفاً لاتينياً أو رقماً"));return;}
        try{JSONObject next=new JSONObject(config.toString()).put("project",name);Vault.save(this,next);
            project=name;config=next;dashboard();}
        catch(Exception e){message("Unable to save this project selection");}
    }
    private void models(){
        title(tr("Model settings","إعدادات النموذج"));
        label(screen,tr("Choose a provider. Keys are encrypted with Android Keystore and used only for the provider you select.",
            "اختر المزوّد. تُشفّر المفاتيح عبر Android Keystore وتُستخدم للمزوّد المختار فقط."),15,MUTED,false);
        for(int i=0;i<NAMES.length;i++){
            final int index=i;
            action(screen,NAMES[i]+(selected()==i?"   ✓":""),false,()->model(index));
        }
    }
    private void model(int idx){
        title(NAMES[idx]);LinearLayout p=card();
        boolean same=idx==selected();
        String hint=idx==0?tr("Works without any account. For optional local AI use a separate on-device Ollama runtime.",
            "يعمل دون حساب. التوليد المحلي الاختياري يحتاج محرّك Ollama على الجهاز."):
            tr("This service receives submitted text and any code or excerpts you select. Voice services may process audio. Usage limits and charges may apply.",
            "يستلم المزوّد النصوص والملفات التي تختار إرسالها. قد تعالج خدمة الصوت التسجيل وقد تنطبق رسوم.");
        label(p,hint,15,MUTED,false);
        EditText id=field(p,tr("Model ID","معرّف النموذج"),same?config.optString("model",""):idx==1?"kilo-auto/free":"",false);
        if(idx==1)id.setText("kilo-auto/free");
        EditText key=idx<2?null:field(p,tr("API key","مفتاح API"),same?config.optString("key",""):"",true);
        action(p,tr("Save model","حفظ النموذج"),true,()->{
            String m=id.getText().toString().trim(),k=key==null?"":key.getText().toString().trim();
            if(m.length()>160 || (idx>=2 && (m.isEmpty()||k.isEmpty())) ||
                (idx==1 && !m.equals("kilo-auto/free")&&!m.endsWith(":free"))){
                message(tr("Check the selected model and key","راجع النموذج والمفتاح"));return;
            }
            try{
                JSONObject next=new JSONObject(config.toString()).put("provider",PROVIDERS[idx]).put("model",m).put("key",k);
                Vault.save(this,next);config=next;dashboard();
            }catch(Exception e){message("Could not save model settings");}
        });
    }
    private String asset(String name) throws IOException {
        try(InputStream stream=getAssets().open(name);ByteArrayOutputStream out=new ByteArrayOutputStream()){
            byte[] buf=new byte[8192];int n;
            while((n=stream.read(buf))!=-1)out.write(buf,0,n);
            return out.toString("UTF-8");
        }
    }
    private void accounts(){
        title(tr("Connected apps","الحسابات المرتبطة"));
        LinearLayout p=card();
        label(p,tr("Optional Composio project. Use your own project key and auth config IDs. Sign in from Apps in online Studio. Never enter an email password here.",
            "ربط اختياري عبر Composio. أدخل مفتاح مشروعك ومعرّفات الربط ثم افتح Apps بالوضع المتصل. لا تُدخل كلمة مرور البريد."),15,MUTED,false);
        JSONObject saved=config.optJSONObject("connections");
        if(saved==null)saved=new JSONObject();
        JSONObject ids=saved.optJSONObject("configs");
        if(ids==null)ids=new JSONObject();
        EditText key=field(p,tr("Composio project key","مفتاح مشروع Composio"),saved.optString("key",""),true);
        CheckBox writes=new CheckBox(this);writes.setText(tr("Enable changes with review for each action","السماح بالتغييرات بعد مراجعة كل عملية"));
        writes.setChecked(saved.optBoolean("allow_writes",false));add(p,writes,10);
        Map<String,EditText> fields=new LinkedHashMap<>();
        try {
            JSONArray catalog=new JSONArray(asset("services.json"));
            for(int i=0;i<catalog.length();i++){
                JSONObject service=catalog.getJSONObject(i);String slug=service.getString("slug");
                fields.put(slug,field(p,service.getString("name"),ids.optString(slug,""),false));
            }
        }catch(Exception e){message("Cannot load service catalog");return;}
        action(p,tr("Save connections","حفظ إعدادات الربط"),true,()->{
            try{
                JSONObject available=new JSONObject();
                for(Map.Entry<String,EditText> e:fields.entrySet()){
                    String v=e.getValue().getText().toString().trim();
                    if(v.isEmpty())continue;
                    if(!v.matches("[A-Za-z0-9_-]{1,128}")){message("Invalid ID · "+e.getKey());return;}
                    available.put(e.getKey(),v);
                }
                String k=key.getText().toString().trim();
                if(available.length()>0 && k.isEmpty()){message("Enter the Composio project key");return;}
                JSONObject links=new JSONObject().put("key",k).put("configs",available).put("allow_writes",writes.isChecked());
                JSONObject next=new JSONObject(config.toString()).put("connections",links);
                Vault.save(this,next);config=next;dashboard();
            }catch(Exception e){message("Connection settings could not be saved");}
        });
    }

    private void privacy(){
        title(tr("Privacy & data","الخصوصية والبيانات"));
        LinearLayout p=card();
        try {label(p,asset("privacy.md"),15,MUTED,false);}
        catch(Exception e){message("Privacy information unavailable");}
        action(screen,tr("Report a problem","الإبلاغ عن مشكلة"),false,this::report);
        action(screen,tr("Open-source licenses","التراخيص"),false,()->{
            title(tr("Licenses","التراخيص"));
            try{
                String[] names=getAssets().list("legal");
                if(names!=null)for(String name:names)action(screen,name,false,()->{
                    try{new AlertDialog.Builder(this).setTitle(name).setMessage(asset("legal/"+name))
                        .setPositiveButton("OK",null).show();}catch(Exception e){message("Cannot open license");}
                });
            }catch(Exception e){message("Cannot open licenses");}
        });
        action(screen,tr("Forget keys and settings","حذف المفاتيح والإعدادات"),false,this::forget);
        action(screen,tr("Erase all app data","حذف جميع بيانات التطبيق"),false,()->new AlertDialog.Builder(this)
            .setTitle(tr("Permanently erase this installation?","حذف بيانات هذا التطبيق نهائياً؟"))
            .setMessage(tr("Projects, notes, local link records and settings will be deleted. Revoke grants with each provider separately.",
                "ستحذف مشاريعك وملاحظاتك وإعداداتك. ألغِ صلاحيات الربط لدى المزوّدين بشكل منفصل."))
            .setPositiveButton(tr("Erase","حذف"),(d,i)->getSystemService(ActivityManager.class).clearApplicationUserData())
            .setNegativeButton(android.R.string.cancel,null).show());
    }
    private void forget(){
        new AlertDialog.Builder(this).setTitle(tr("Forget saved keys?","حذف المفاتيح المحفوظة؟"))
            .setMessage(tr("Disconnect services in Apps first. Your local projects and notes will remain.",
                "افصل الخدمات من Apps أولاً. ستبقى المشاريع والملاحظات."))
            .setNegativeButton(android.R.string.cancel,null)
            .setPositiveButton(android.R.string.ok,(d,i)->{
                try{Vault.forget(this);broken=false;ready=false;home();}
                catch(Exception e){message("Unable to clear settings");}
            }).show();
    }
    private void report(){
        if(BuildConfig.REPORT_URL.isEmpty()){publicReport();return;}
        LinearLayout form=new LinearLayout(this);form.setOrientation(LinearLayout.VERTICAL);
        form.setPadding(dp(20),dp(10),dp(20),dp(6));
        label(form,tr("Only the category and your description will be sent. Do not include personal information.",
            "سنرسل الفئة والوصف فقط. لا تضع معلومات شخصية."),14,MUTED,false);
        Spinner category=new Spinner(this);
        String[] options={tr("Unsafe content","محتوى ضار"),tr("Incorrect response","إجابة غير صحيحة"),
            tr("Privacy concern","الخصوصية"),tr("Other","أخرى")};
        category.setAdapter(new ArrayAdapter<>(this,android.R.layout.simple_spinner_dropdown_item,options));
        add(form,category,12);
        EditText details=field(form,tr("Description · optional","الوصف · اختياري"),"",false);
        details.setSingleLine(false);details.setMaxLines(4);
        details.setFilters(new android.text.InputFilter[]{new android.text.InputFilter.LengthFilter(600)});
        new AlertDialog.Builder(this).setTitle(tr("Report to developer","الإبلاغ للمطوّر")).setView(form)
            .setNegativeButton(android.R.string.cancel,null)
            .setPositiveButton(tr("Send report","إرسال البلاغ"),(d,i)->{
                String[] codes={"unsafe","inaccurate","privacy","other"};
                String code=codes[category.getSelectedItemPosition()],description=details.getText().toString();
                POOL.execute(()->sendReport(code,description));
            }).show();
    }
    private void sendReport(String category,String details){
        javax.net.ssl.HttpsURLConnection conn=null;
        boolean delivered=false;
        try{
            byte[] body=new JSONObject().put("category",category).put("details",details).toString().getBytes(StandardCharsets.UTF_8);
            conn=(javax.net.ssl.HttpsURLConnection)new java.net.URL(BuildConfig.REPORT_URL).openConnection();
            conn.setRequestMethod("POST");conn.setInstanceFollowRedirects(false);
            conn.setRequestProperty("Content-Type","application/json");conn.setDoOutput(true);
            conn.setFixedLengthStreamingMode(body.length);conn.setConnectTimeout(12000);conn.setReadTimeout(12000);
            try(OutputStream out=conn.getOutputStream()){out.write(body);}
            delivered=conn.getResponseCode()==201;
        }catch(Exception ignored){}finally{if(conn!=null)conn.disconnect();}
        final boolean ok=delivered;
        runOnUiThread(()->{if(!isDestroyed())message(ok?tr("Report received","تم استلام البلاغ"):tr("Delivery not confirmed","لم يتأكد الاستلام"));});
    }
    private void publicReport(){
        new AlertDialog.Builder(this).setTitle(tr("Report an AI response or app problem","الإبلاغ عن رد أو مشكلة"))
            .setMessage(tr("Open the project issue form. Posts are public. Describe the problem without private content. No messages or files are attached automatically.",
                "نموذج GitHub علني. صف المشكلة دون بيانات خاصة. لن يتم إرفاق المحادثة أو الملفات تلقائياً."))
            .setNegativeButton(android.R.string.cancel,null)
            .setPositiveButton(tr("Open form","فتح النموذج"),(d,i)->{
                try{startActivity(new Intent(Intent.ACTION_VIEW,Uri.parse(ISSUES)));}
                catch(Exception e){message("Install a browser to open the form");}
            }).show();
    }
    private String landing="Today";
    private void launch(String screenName){
        if(starting)return;
        starting=true;landing=screenName;
        status.setText(tr("Opening your workspace…","جارٍ فتح المشروع…"));
        long now=epoch;
        try{
            byte[] setup=new JSONObject(config.toString()).put("directory",getFilesDir().getCanonicalPath())
                .put("project",project).toString().getBytes(StandardCharsets.UTF_8);
            POOL.execute(()->{
                String error;
                try{
                    byte[] out=requestNative(1,setup);
                    JSONObject response=new JSONObject(new String(out,StandardCharsets.UTF_8));
                    error=response.has("error")?response.getString("error"):null;
                }catch(Throwable t){error="Unable to start this workspace. Check the model and retry.";}
                finally{Arrays.fill(setup,(byte)0);}
                final String failure=error;
                runOnUiThread(()->{
                    if(isDestroyed()||isFinishing()||now!=epoch)return;
                    starting=false;
                    if(failure==null)attachStudio(INDEX);
                    else status.setText(failure);
                });
            });
        }catch(Exception e){starting=false;status.setText("Unable to open private storage");}
    }
    @Override protected WebResourceResponse bundled(WebResourceRequest r){
        String url=r.getUrl().toString();
        if("GET".equals(r.getMethod()) && url.startsWith(BASE)){
            String name=url.substring(BASE.length());
            if(name.matches("index\\.html|(?:app|phone)\\.css|(?:app|phone|core|studio|desk|talk|apps)\\.js")){
                try{
                    String mime=name.endsWith(".html")?"text/html":name.endsWith(".css")?"text/css":"application/javascript";
                    InputStream body;
                    if(name.equals("index.html")){
                        String html=asset(name).replace("</head>","<link rel=\"stylesheet\" href=\"/phone.css\"></head>")
                            .replace("<script defer src=\"/core.js\">","<script defer src=\"/phone.js\"></script><script defer src=\"/core.js\">")
                            .replace("<body>","<body data-landing=\""+landing+"\">");
                        body=new ByteArrayInputStream(html.getBytes(StandardCharsets.UTF_8));
                    }else body=getAssets().open(name);
                    Map<String,String> headers=new HashMap<>();
                    headers.put("Content-Security-Policy","default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; frame-src 'self' blob:; base-uri 'none'; form-action 'none'; object-src 'none'");
                    headers.put("X-Content-Type-Options","nosniff");
                    headers.put("Cache-Control","no-store");
                    return new WebResourceResponse(mime,"utf-8",200,"OK",headers,body);
                }catch(IOException ignore){}
            }
        }
        return new WebResourceResponse("text/plain","utf-8",403,"Denied",Collections.emptyMap(),new ByteArrayInputStream(new byte[0]));
    }
    @Override protected boolean mobilePrompt(WebView view,String key,String value){
        if("dragon-report".equals(key)){view.post(this::report);return true;}
        if(!"dragon-api".equals(key))return false;
        if(value==null || value.length()>1500100 || view!=page)return true;
        int split=value.indexOf('\n');
        if(split<1 || split>9)return true;
        String id=value.substring(0,split);
        if(!id.matches("[1-9][0-9]{0,8}"))return true;
        final long generation=epoch;
        try{
            POOL.execute(()->{
                String response;
                try{
                    byte[] bytes=requestNative(0,value.substring(split+1).getBytes(StandardCharsets.UTF_8));
                    if(bytes==null)throw new IOException();
                    response=Base64.encodeToString(bytes,Base64.NO_WRAP);
                }catch(Throwable e){response="";}
                String payload=response;
                runOnUiThread(()->{
                    if(page==view && epoch==generation && !isDestroyed())
                        view.evaluateJavascript("window.DragonMobile?.receive("+id+",'"+payload+"')",null);
                });
            });
        }catch(RejectedExecutionException e){
            view.post(()->{if(page==view)view.evaluateJavascript("window.DragonMobile?.receive("+id+",'')",null);});
        }
        return true;
    }
    @Override protected void returnHome(){
        WebView current=page;
        if(current==null)return;
        current.evaluateJavascript("typeof window.mobileCanClose==='function'?window.mobileCanClose():true",result->{
            if(current!=page)return;
            if("false".equals(result)){message(tr("Finish or deny pending actions first","أكمل أو ارفض الطلب المعلّق أولاً"));return;}
            new AlertDialog.Builder(this).setTitle(tr("Return to Home?","العودة للرئيسية؟"))
                .setMessage(tr("Unsaved drafts and this conversation will close.","ستُغلق المحادثة والمسودات غير المحفوظة."))
                .setNegativeButton(android.R.string.cancel,null)
                .setPositiveButton(android.R.string.ok,(d,i)->{if(current==page)home();}).show();
        });
    }
    @Override public void onBackPressed(){back();}
    @Override protected void onDestroy(){epoch++;super.onDestroy();}
}
