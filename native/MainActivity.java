package io.github.tharunstryker.pestle;

import android.graphics.Color;
import android.os.Bundle;
import android.view.Window;
import androidx.core.view.WindowCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(Pestle.class);
        super.onCreate(savedInstanceState);
        Window w = getWindow();
        if (w != null) {
            WindowCompat.setDecorFitsSystemWindows(w, true);
            w.setStatusBarColor(Color.parseColor("#0F1916"));
            w.setNavigationBarColor(Color.parseColor("#000000"));
            w.setStatusBarColor(Color.parseColor("#000000"));
            w.getDecorView().setBackgroundColor(Color.BLACK);
            WindowCompat.getInsetsController(w, w.getDecorView()).setAppearanceLightStatusBars(false);
        }
    }
}
