package io.github.tharunstryker.pestle;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;
public class MainActivity extends BridgeActivity {
    @Override public void onCreate(Bundle s) { registerPlugin(Pestle.class); super.onCreate(s); }
}
