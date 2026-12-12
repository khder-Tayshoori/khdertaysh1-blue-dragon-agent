package dev.bluedragon.companion;

import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONObject;

/** Configuration never crosses the WebView boundary. */
final class Vault {
    private static final String ALIAS = "blue-dragon.settings.v1";
    private static final String PREFS = "mobile-private";
    private static SecretKey key() throws Exception {
        KeyStore store=KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (store.containsAlias(ALIAS)) return (SecretKey)store.getKey(ALIAS,null);
        KeyGenerator keys=KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,"AndroidKeyStore");
        keys.init(new KeyGenParameterSpec.Builder(ALIAS,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
            .setKeySize(256).setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return keys.generateKey();
    }
    static JSONObject open(Context ctx) throws Exception {
        String saved=ctx.getSharedPreferences(PREFS,0).getString("sealed",null);
        if(saved==null) return new JSONObject();
        JSONObject record=new JSONObject(saved);
        Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE,key(),new GCMParameterSpec(128,Base64.decode(record.getString("iv"),Base64.NO_WRAP)));
        byte[] raw=cipher.doFinal(Base64.decode(record.getString("data"),Base64.NO_WRAP));
        return new JSONObject(new String(raw,StandardCharsets.UTF_8));
    }
    static void save(Context ctx,JSONObject data) throws Exception {
        Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE,key());
        byte[] raw=cipher.doFinal(data.toString().getBytes(StandardCharsets.UTF_8));
        JSONObject record=new JSONObject().put("iv",Base64.encodeToString(cipher.getIV(),Base64.NO_WRAP))
            .put("data",Base64.encodeToString(raw,Base64.NO_WRAP));
        if(!ctx.getSharedPreferences(PREFS,0).edit().putString("sealed",record.toString()).commit())
            throw new java.io.IOException("Cannot save settings");
    }
    static void forget(Context ctx) throws Exception {
        KeyStore store=KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        store.deleteEntry(ALIAS);
        if(!ctx.getSharedPreferences(PREFS,0).edit().clear().commit())
            throw new java.io.IOException("Cannot clear settings");
    }
}
