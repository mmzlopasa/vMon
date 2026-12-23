# Google's code scanner creates these by name. Its own rule keeps the classes but
# not their constructors, and then opening the scanner crashes the app.
# https://github.com/googlesamples/mlkit/issues/1018
-keep class * implements com.google.firebase.components.ComponentRegistrar { <init>(); }
