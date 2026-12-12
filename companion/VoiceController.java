package dev.bluedragon.companion;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;
import android.webkit.WebView;
import java.util.ArrayList;
import java.util.Locale;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Foreground speech. Only final text crosses into the local Studio page. */
final class VoiceController {
    static final int MIC = 32;
    private final Activity owner;
    private final WebView view;
    private SpeechRecognizer ear;
    private TextToSpeech speaker;
    private boolean ready, closed, consent, pendingConsent, localOnly;
    private int turn = -1;
    private JSONObject waiting, request;

    private boolean initialized;

    VoiceController(Activity owner, WebView view) {
        this.owner=owner;
        this.view=view;
        speaker=new TextToSpeech(owner,status -> owner.getWindow().getDecorView().post(()->{
            if (closed) return;
            ready=status==TextToSpeech.SUCCESS;
            initialized=true;
            if (ready) speaker.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                @Override public void onStart(String id) {}
                @Override public void onDone(String id) { ended(id,"done"); }
                @Override public void onError(String id) { ended(id,"error"); }
            });
            if (waiting!=null) { JSONObject saved=waiting; waiting=null; handle(saved); }
        }));
    }

    private void ended(String id,String event) {
        owner.runOnUiThread(()->{
            if (Integer.toString(turn).equals(id)) emit(turn,event,"Playback stopped");
        });
    }

    private void emit(int id,String event,String text) {
        if (closed || id!=turn) return;
        view.evaluateJavascript("window.dragonVoiceEvent?.("+id+","+JSONObject.quote(event)+","+
            JSONObject.quote(text)+")",null);
    }

    void stop() {
        turn=-1;
        waiting=null;
        request=null;
        if (ear!=null) { ear.cancel();ear.destroy();ear=null; }
        if (speaker!=null) speaker.stop();
    }
    void leave() { consent=false;stop(); }
    void close() {
        leave();closed=true;
        if (speaker!=null) speaker.shutdown();
    }

    void permission(boolean granted) {
        if (closed || request==null) return;
        if (granted) recognize(request);
        else emit(turn,"error","Microphone permission denied");
    }

    void handle(JSONObject obj) {
        if (closed) return;
        String action=obj.optString("action");
        if ("end".equals(action)) { leave();return; }
        if ("stop".equals(action)) { stop();return; }
        int id=obj.optInt("id",-1);
        if (id<0) return;
        boolean offline=obj.optBoolean("offline",true);
        if ("voices".equals(action)) {
            if (!ready) return;
            JSONArray names=new JSONArray();
            Set<Voice> voices=speaker.getVoices();
            if (voices!=null) for (Voice voice:voices) {
                if (offline && voice.isNetworkConnectionRequired()) continue;
                if (voice.getLocale().getLanguage().equals(Locale.forLanguageTag(obj.optString("lang")).getLanguage()))
                    names.put(voice.getName());
            }
            view.evaluateJavascript("window.dragonVoices?.("+names+")",null);
            return;
        }
        stop();
        turn=id;
        try {
            if ("speak".equals(action)) {
                if (!ready && initialized) { emit(id,"error","Speech output is unavailable");return; }
                if (!ready) { waiting=obj; return; }
                speak(obj,offline);
            } else if ("listen".equals(action)) {
                request=obj;
                if (consent && localOnly==offline) { begin(obj);return; }
                if (pendingConsent) { emit(id,"error","Finish the pending microphone request");return; }
                pendingConsent=true;
                String mode=offline?"On-device speech only.":"Your Android speech service may process audio online.";
                new AlertDialog.Builder(owner).setTitle("Start a voice session?")
                    .setMessage(mode+" Studio can listen again after each answer until you end the conversation.")
                    .setPositiveButton("Start",(d,i)->{
                        pendingConsent=false;
                        if (id!=turn || closed) return;
                        consent=true;localOnly=offline;begin(obj);
                    }).setNegativeButton("Cancel",(d,i)->{pendingConsent=false;emit(id,"error","Voice cancelled");})
                    .setOnCancelListener(d->{pendingConsent=false;emit(id,"error","Voice cancelled");}).show();
            }
        } catch (RuntimeException e) { emit(id,"error","Speech service unavailable"); }
    }

    private void begin(JSONObject obj) {
        if (owner.checkSelfPermission(Manifest.permission.RECORD_AUDIO)!=PackageManager.PERMISSION_GRANTED) {
            owner.requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO},MIC);
        } else recognize(obj);
    }

    private void speak(JSONObject obj,boolean offline) {
        Locale lang=Locale.forLanguageTag(obj.optString("lang","en-US"));
        String name=obj.optString("voice","");
        Set<Voice> voices=speaker.getVoices();
        Voice selected=null;
        if (voices!=null) for (Voice voice:voices) {
            if (!voice.getLocale().getLanguage().equals(lang.getLanguage())) continue;
            if (offline && voice.isNetworkConnectionRequired()) continue;
            if (voice.getName().equals(name)) { selected=voice;break; }
            if (selected==null || voice.getLocale().equals(lang)) selected=voice;
        }
        if (selected==null || speaker.setVoice(selected)==TextToSpeech.ERROR) {
            emit(turn,"error","Install an Android voice for this language");return;
        }
        speaker.setSpeechRate((float)Math.max(0.6,Math.min(1.6,obj.optDouble("rate",1))));
        String text=obj.optString("text","");
        if (text.length()>TextToSpeech.getMaxSpeechInputLength() ||
                speaker.speak(text,TextToSpeech.QUEUE_FLUSH,null,Integer.toString(turn))==TextToSpeech.ERROR)
            emit(turn,"error","Speech playback unavailable");
    }

    private void recognize(JSONObject obj) {
        final int id=turn;
        try {
            if (obj.optBoolean("offline",true)) {
                if (Build.VERSION.SDK_INT<31 || !SpeechRecognizer.isOnDeviceRecognitionAvailable(owner)) {
                    emit(id,"error","On-device speech is not available. Type instead.");return;
                }
                ear=SpeechRecognizer.createOnDeviceSpeechRecognizer(owner);
            } else {
                if (!SpeechRecognizer.isRecognitionAvailable(owner)) {
                    emit(id,"error","Install a speech recognition service");return;
                }
                ear=SpeechRecognizer.createSpeechRecognizer(owner);
            }
            ear.setRecognitionListener(new RecognitionListener() {
                public void onReadyForSpeech(Bundle b) {}
                public void onBeginningOfSpeech() {}
                public void onRmsChanged(float v) {}
                public void onBufferReceived(byte[] buf) {}
                public void onEndOfSpeech() {}
                public void onPartialResults(Bundle b) {}
                public void onEvent(int i, Bundle b) {}
                public void onError(int err) { emit(id,"error","Recognition ended ("+err+"). Tap to retry."); }
                public void onResults(Bundle b) {
                    ArrayList<String> words=b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                    if (words==null || words.isEmpty()) emit(id,"error","No speech detected");
                    else emit(id,"result",words.get(0));
                }
            });
            Intent intent=new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, obj.optString("lang","en-US"));
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL,RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
            intent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS,1);
            intent.putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE,localOnly);
            ear.startListening(intent);
        } catch (RuntimeException e) { emit(id,"error","Speech recognition failed to start"); }
    }
}
