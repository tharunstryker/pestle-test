package io.github.tharunstryker.pestletest;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle state) {
        registerPlugin(PestleTest.class);
        super.onCreate(state);
    }
}
